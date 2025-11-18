use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken, metadata::{MasterEditionAccount, Metadata, MetadataAccount}, token::{Token, TransferChecked, transfer_checked}, token_interface::{Mint, TokenAccount}
};

use crate::{Listing, Marketplace, error::NfxError};

pub fn handler(ctx: Context<ListNft>, price: u64) -> Result<()> {
    ctx.accounts.list_nft(price, ctx.bumps)?;
    Ok(())
}

#[derive(Accounts)]
pub struct ListNft<'info> {
    #[account(mut)]
    // seller of the NFT
    pub seller: Signer<'info>,
    // nft being listed for sale
    pub nft_mint: InterfaceAccount<'info, Mint>,
    #[account(
        init,
        payer = seller,
        space = 8 + Listing::INIT_SPACE,
        seeds = [b"listing", seller.key().as_ref(), marketplace.key().as_ref(), nft_mint.key().as_ref()],
        bump
    )]
    pub listing: Account<'info, Listing>,
    #[account(
        seeds = [b"marketplace"],
        bump = marketplace.bump,
    )]
    // The NFT marketplace
    pub marketplace: Account<'info, Marketplace>,
    #[account(
        init,
        payer = seller,
        associated_token::mint = nft_mint,
        associated_token::authority = listing,
    )]
    // ATA owned by the listing PDA that has custody of the NFT while it is on sale
    // basically a vault
    pub vault: InterfaceAccount<'info, TokenAccount>,
    #[account(
        mut,
        associated_token::mint = nft_mint,
        associated_token::authority = seller,
        constraint = seller_token_account.owner == seller.key()
    )]
    // Seller's existing ATA that currently holds the NFT
    // NFT will be transferred from here to the vault
    pub seller_token_account: InterfaceAccount<'info, TokenAccount>,
    // Collection mint used to validate the NFT belongs to the marketplace collection
    pub collection_mint: InterfaceAccount<'info, Mint>,

    #[account(
        seeds = [
            b"metadata",
            metadata_program.key().as_ref(),
            nft_mint.key().as_ref(),
        ],
        seeds::program = metadata_program.key(),
        bump,
        constraint = metadata.collection.as_ref().unwrap().key.as_ref() == collection_mint.key().as_ref(),
        constraint = metadata.collection.as_ref().unwrap().verified == true,
    )]
    // Metadata account for the NFT, ensures verified collection membership
    pub metadata: Account<'info, MetadataAccount>,

    #[account(
        seeds = [
            b"metadata", 
            metadata_program.key().as_ref(),
            nft_mint.key().as_ref(),
            b"edition"
        ],
        seeds::program = metadata_program.key(),
        bump,
    )]
    // Master edition PDA ensures NFT is part of a collection with limited supply
    pub master_edition: Account<'info, MasterEditionAccount>,
    pub metadata_program: Program<'info, Metadata>,
    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
}

impl<'info> ListNft<'info> {
    pub fn list_nft(&mut self, price: u64, bumps: ListNftBumps) -> Result<()> {
        require!(price > 0, NfxError::InvalidPrice);

        self.listing.price = price;
        self.listing.bump = bumps.listing;
        self.listing.seller = self.seller.key();
        self.listing.nft_mint = self.nft_mint.key();
        self.listing.on_sale = true;

        // transfer nft to listing vault
        let cpi_ctx = CpiContext::new(
            self.token_program.to_account_info(),
            TransferChecked {
                from: self.seller_token_account.to_account_info(),
                mint: self.nft_mint.to_account_info(),
                to: self.vault.to_account_info(),
                authority: self.seller.to_account_info(),
            },
        );

        transfer_checked(cpi_ctx, 1,self.nft_mint.decimals)?;
        Ok(())
    }
}
