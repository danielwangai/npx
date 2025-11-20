import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { Connection, PublicKey, SystemProgram, SYSVAR_RENT_PUBKEY } from "@solana/web3.js";
import { Nfx } from "../target/types/nfx";
import * as assert from "assert";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createMint,
  getAccount,
  getOrCreateAssociatedTokenAccount,
  mintTo,
} from "@solana/spl-token";
import {
  PROGRAM_ID as TOKEN_METADATA_PROGRAM_ID,
  createCreateMasterEditionV3Instruction,
  createCreateMetadataAccountV3Instruction,
  createVerifyCollectionInstruction,
} from "@metaplex-foundation/mpl-token-metadata";

describe("nfx", () => {
  // Configure the client to use the local cluster.
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const connection = provider.connection as unknown as Connection;

  const program = anchor.workspace.nfx as Program<Nfx>;
  const admin = anchor.web3.Keypair.generate();
  const seller = anchor.web3.Keypair.generate();
  const buyer = anchor.web3.Keypair.generate();
  const protocolFee = 5;
  const marketplacePda = getMarketplaceAddress(program.programId);
  const treasuryPda = getTreasuryAddress(program.programId, marketplacePda);

  before(async () => {
    await airdrop(admin.publicKey);
    await airdrop(seller.publicKey);
    await airdrop(buyer.publicKey);
    // create a new marketplace
    await program.methods
      .initializeMarketplace(protocolFee)
      .accounts({
        admin: admin.publicKey,
        marketplace: marketplacePda,
        treasury: treasuryPda,
        systemProgram: anchor.web3.SystemProgram.programId,
        // Anchor's TS helper currently struggles to infer PDA accounts, so cast.
      } as any)
      .signers([admin])
      .rpc();
    console.log("Marketplace created successfully");

    await fundAccountIfNeeded(treasuryPda, 500_000_000);
  });

  it("Is initialized!", async () => {
    // fetch marketplace
    const marketplace = await program.account.marketplace.fetch(marketplacePda);
    assert.equal(marketplace.admin.toBase58(), admin.publicKey.toBase58());
    assert.equal(marketplace.feeRate, protocolFee);
  });

  it("Prevents marketplace reinitialization", async () => {
    try {
      await program.methods
        .initializeMarketplace(protocolFee)
        .accounts({
          admin: admin.publicKey,
          marketplace: marketplacePda,
          treasury: treasuryPda,
          systemProgram: anchor.web3.SystemProgram.programId,
        } as any)
        .signers([admin])
        .rpc();
      assert.fail("Expected marketplace reinitialization to fail");
    } catch (err) {
      const anchorError = err as anchor.AnchorError;
      const code = anchorError.error?.errorCode?.code;
      const message = anchorError.error?.errorMessage ?? anchorError.message;
      assert.ok(
        code === "AccountAlreadyInitialized" || message.includes("already in use"),
        `Unexpected error when reinitializing marketplace: ${message}`
      );
    }
  });

  it("Allows a seller to list an NFT successfully", async () => {
    const { listingPda, nftMint, sellerTokenAccount, vaultAta, priceLamports } = await setupListedNft(
      new anchor.BN(1_000_000)
    );

    // 5. Assert listing state and custody transfer.
    // asset should be moved from seller wallet to listing vault
    const listingAccount = await program.account.listing.fetch(listingPda);
    assert.equal(listingAccount.seller.toBase58(), seller.publicKey.toBase58());
    assert.equal(listingAccount.nftMint.toBase58(), nftMint.toBase58());
    assert.equal(listingAccount.onSale, true);
    assert.equal(listingAccount.price.toNumber(), priceLamports.toNumber());

    const sellerTokenAfter = await getAccount(connection, sellerTokenAccount);
    const vaultTokenAfter = await getAccount(connection, vaultAta);
    assert.equal(Number(sellerTokenAfter.amount), 0);
    assert.equal(Number(vaultTokenAfter.amount), 1);
  });

  it("Allows a buyer to purchase a listed NFT", async () => {
    const { listingPda, nftMint, vaultAta, priceLamports } = await setupListedNft(new anchor.BN(2_000_000));
    const buyerAta = anchor.utils.token.associatedAddress({
      mint: nftMint,
      owner: buyer.publicKey,
    });

    const sellerBalanceBefore = await connection.getBalance(seller.publicKey);
    const treasuryBalanceBefore = await connection.getBalance(treasuryPda);

    await program.methods
      .buyNft()
      .accounts({
        buyer: buyer.publicKey,
        nftMint,
        listing: listingPda,
        vault: vaultAta,
        buyerTokenAccount: buyerAta,
        seller: seller.publicKey,
        marketplace: marketplacePda,
        protocolTreasury: treasuryPda,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      } as any)
      .signers([buyer])
      .rpc();

    const listingAccount = await program.account.listing.fetch(listingPda);
    assert.equal(listingAccount.onSale, false);

    const buyerTokenAfter = await getAccount(connection, buyerAta);
    assert.equal(Number(buyerTokenAfter.amount), 1);

    const vaultTokenAfter = await getAccount(connection, vaultAta);
    assert.equal(Number(vaultTokenAfter.amount), 0);

    const sellerBalanceAfter = await connection.getBalance(seller.publicKey);
    const treasuryBalanceAfter = await connection.getBalance(treasuryPda);

    const expectedProtocolFee = (priceLamports.toNumber() * protocolFee) / 100;
    const expectedSellerProceeds = priceLamports.toNumber() - expectedProtocolFee;

    assert.equal(sellerBalanceAfter - sellerBalanceBefore, expectedSellerProceeds);
    assert.equal(treasuryBalanceAfter - treasuryBalanceBefore, expectedProtocolFee);
  });

  it("Allows a seller to delist an unsold NFT", async () => {
    const { listingPda, nftMint, sellerTokenAccount, vaultAta } = await setupListedNft(new anchor.BN(3_000_000));

    const sellerBalanceBefore = await getAccount(connection, sellerTokenAccount);
    const vaultBalanceBefore = await getAccount(connection, vaultAta);
    assert.equal(Number(sellerBalanceBefore.amount), 0);
    assert.equal(Number(vaultBalanceBefore.amount), 1);

    await program.methods
      .delistNft()
      .accounts({
        seller: seller.publicKey,
        nftMint,
        listing: listingPda,
        marketplace: marketplacePda,
        vault: vaultAta,
        sellerTokenAccount,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      } as any)
      .signers([seller])
      .rpc();

    const sellerBalanceAfter = await getAccount(connection, sellerTokenAccount);
    const vaultBalanceAfter = await getAccount(connection, vaultAta);
    assert.equal(Number(sellerBalanceAfter.amount), 1);
    assert.equal(Number(vaultBalanceAfter.amount), 0);

    const listingInfo = await connection.getAccountInfo(listingPda);
    assert.equal(listingInfo, null, "Listing account should be closed after delisting");
  });

  async function setupListedNft(priceLamports: anchor.BN) {
    const payer = (provider.wallet as anchor.Wallet & { payer: anchor.web3.Keypair }).payer;

    const collectionMint = await createMint(connection, payer, admin.publicKey, admin.publicKey, 0);
    const collectionTokenAccount = await getOrCreateAssociatedTokenAccount(
      connection,
      payer,
      collectionMint,
      admin.publicKey
    );
    await mintTo(connection, payer, collectionMint, collectionTokenAccount.address, admin, 1);

    const collectionMetadata = await createMetadataAccount({
      provider,
      payer,
      mint: collectionMint,
      mintAuthority: admin,
      name: "NFX Collection",
      symbol: "NFXCOLL",
      uri: "https://example.com/collection.json",
      collection: null,
    });
    const collectionMasterEdition = await createMasterEdition({
      provider,
      payer,
      mint: collectionMint,
      mintAuthority: admin,
      metadata: collectionMetadata,
      maxSupply: new anchor.BN(0),
    });

    const nftMint = await createMint(connection, payer, seller.publicKey, seller.publicKey, 0);
    const sellerTokenAccount = await getOrCreateAssociatedTokenAccount(connection, payer, nftMint, seller.publicKey);
    await mintTo(connection, payer, nftMint, sellerTokenAccount.address, seller, 1);

    const nftMetadata = await createMetadataAccount({
      provider,
      payer,
      mint: nftMint,
      mintAuthority: seller,
      name: "Seller NFT",
      symbol: "SNFT",
      uri: "https://example.com/nft.json",
      collection: {
        verified: false,
        key: collectionMint,
      },
    });
    const nftMasterEdition = await createMasterEdition({
      provider,
      payer,
      mint: nftMint,
      mintAuthority: seller,
      metadata: nftMetadata,
      maxSupply: null,
    });

    await verifyCollectionMembership({
      provider,
      payer,
      metadata: nftMetadata,
      collectionAuthority: admin,
      collectionMint,
      collectionMetadata,
      collectionMasterEdition,
    });

    const listingPda = getListingAddress(program.programId, seller.publicKey, marketplacePda, nftMint);
    const vaultAta = anchor.utils.token.associatedAddress({
      mint: nftMint,
      owner: listingPda,
    });

    await program.methods
      .listNft(priceLamports)
      .accounts({
        seller: seller.publicKey,
        nftMint,
        listing: listingPda,
        marketplace: marketplacePda,
        vault: vaultAta,
        sellerTokenAccount: sellerTokenAccount.address,
        collectionMint,
        metadata: nftMetadata,
        masterEdition: nftMasterEdition,
        metadataProgram: TOKEN_METADATA_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      } as any)
      .signers([seller])
      .rpc();

    return {
      priceLamports,
      listingPda,
      nftMint,
      sellerTokenAccount: sellerTokenAccount.address,
      vaultAta,
    };
  }

  async function airdrop(publicKey: anchor.web3.PublicKey) {
    const sig = await program.provider.connection.requestAirdrop(
      publicKey,
      1_000_000_000 // 1 SOL
    );
    await program.provider.connection.confirmTransaction(sig, "confirmed");
  }

  async function fundAccountIfNeeded(address: PublicKey, minLamports: number) {
    const current = await connection.getBalance(address);
    if (current >= minLamports) {
      return;
    }
    const sig = await connection.requestAirdrop(address, minLamports - current);
    await connection.confirmTransaction(sig, "confirmed");
  }

  function getMarketplaceAddress(programID: PublicKey) {
    return PublicKey.findProgramAddressSync(
      [anchor.utils.bytes.utf8.encode("marketplace")],
      programID
    )[0];
  }

function getTreasuryAddress(programID: PublicKey, marketplaceAddress: PublicKey) {
    return PublicKey.findProgramAddressSync(
      [anchor.utils.bytes.utf8.encode("protocol_treasury"), marketplaceAddress.toBuffer()],
      programID
    )[0];
  }

});

function getListingAddress(programId: PublicKey, seller: PublicKey, marketplace: PublicKey, mint: PublicKey) {
  return PublicKey.findProgramAddressSync(
    [
      anchor.utils.bytes.utf8.encode("listing"),
      seller.toBuffer(),
      marketplace.toBuffer(),
      mint.toBuffer(),
    ],
    programId
  )[0];
}

async function createMetadataAccount({
  provider,
  payer,
  mint,
  mintAuthority,
  name,
  symbol,
  uri,
  collection,
  collectionDetails,
}: {
  provider: anchor.AnchorProvider;
  payer: anchor.web3.Keypair;
  mint: PublicKey;
  mintAuthority: anchor.web3.Keypair;
  name: string;
  symbol: string;
  uri: string;
  collection: { verified: boolean; key: PublicKey } | null;
  collectionDetails?: { __kind: "V1"; size: anchor.BN };
}) {
  const metadata = getMetadataPda(mint);
  const ix = createCreateMetadataAccountV3Instruction(
    {
      metadata,
      mint,
      mintAuthority: mintAuthority.publicKey,
      payer: payer.publicKey,
      updateAuthority: mintAuthority.publicKey,
    },
    {
      createMetadataAccountArgsV3: {
        data: {
          name,
          symbol,
          uri,
          sellerFeeBasisPoints: 0,
          creators: null,
          collection,
          uses: null,
        },
        isMutable: true,
        collectionDetails: collectionDetails ?? null,
      },
    }
  );
  await provider.sendAndConfirm(new anchor.web3.Transaction().add(ix), [payer, mintAuthority]);
  return metadata;
}

async function createMasterEdition({
  provider,
  payer,
  mint,
  mintAuthority,
  metadata,
  maxSupply,
}: {
  provider: anchor.AnchorProvider;
  payer: anchor.web3.Keypair;
  mint: PublicKey;
  mintAuthority: anchor.web3.Keypair;
  metadata: PublicKey;
  maxSupply?: anchor.BN | null;
}) {
  const masterEdition = getMasterEditionPda(mint);
  const ix = createCreateMasterEditionV3Instruction(
    {
      edition: masterEdition,
      mint,
      updateAuthority: mintAuthority.publicKey,
      mintAuthority: mintAuthority.publicKey,
      payer: payer.publicKey,
      metadata,
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
      rent: SYSVAR_RENT_PUBKEY,
    },
    {
      createMasterEditionArgs: {
        maxSupply: maxSupply ?? null,
      },
    }
  );
  await provider.sendAndConfirm(new anchor.web3.Transaction().add(ix), [payer, mintAuthority]);
  return masterEdition;
}

async function verifyCollectionMembership({
  provider,
  payer,
  metadata,
  collectionAuthority,
  collectionMint,
  collectionMetadata,
  collectionMasterEdition,
}: {
  provider: anchor.AnchorProvider;
  payer: anchor.web3.Keypair;
  metadata: PublicKey;
  collectionAuthority: anchor.web3.Keypair;
  collectionMint: PublicKey;
  collectionMetadata: PublicKey;
  collectionMasterEdition: PublicKey;
}) {
  const ix = createVerifyCollectionInstruction({
    metadata,
    collectionAuthority: collectionAuthority.publicKey,
    payer: payer.publicKey,
    collectionMint,
    collection: collectionMetadata,
    collectionMasterEditionAccount: collectionMasterEdition,
  });
  await provider.sendAndConfirm(new anchor.web3.Transaction().add(ix), [payer, collectionAuthority]);
}

function getMetadataPda(mint: PublicKey) {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("metadata"), TOKEN_METADATA_PROGRAM_ID.toBuffer(), mint.toBuffer()],
    TOKEN_METADATA_PROGRAM_ID
  )[0];
}

function getMasterEditionPda(mint: PublicKey) {
  return PublicKey.findProgramAddressSync(
    [
      Buffer.from("metadata"),
      TOKEN_METADATA_PROGRAM_ID.toBuffer(),
      mint.toBuffer(),
      Buffer.from("edition"),
    ],
    TOKEN_METADATA_PROGRAM_ID
  )[0];
}
