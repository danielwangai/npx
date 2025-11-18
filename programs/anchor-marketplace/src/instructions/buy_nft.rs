use anchor_lang::{
    prelude::*,
    system_program::{transfer, Transfer},
};
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{transfer_checked, Token, TransferChecked},
    token_interface::{Mint, TokenAccount},
};

use crate::{Listing, Marketplace, error::NfxError};

pub fn handler(ctx: Context<BuyNft>) -> Result<()> {
    ctx.accounts.buy_nft()?;
    Ok(())
}

#[derive(Accounts)]
pub struct BuyNft<'info> {
    #[account(mut)]
    // the party buying the NFT
    pub buyer: Signer<'info>,
    // nft buyer wants to purchase
    pub nft_mint: InterfaceAccount<'info, Mint>,
    #[account(
        mut,
        seeds = [b"listing", seller.key().as_ref(), marketplace.key().as_ref(), nft_mint.key().as_ref()],
        bump
    )]
    pub listing: Account<'info, Listing>,
    #[account(
        mut,
        associated_token::mint = nft_mint,
        associated_token::authority = listing,
    )]
    // account holding the NFT up for sale
    pub vault: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = buyer,
        associated_token::mint = nft_mint,
        associated_token::authority = buyer
    )]
    // the buyer's account that will receive the NFT
    pub buyer_token_account: InterfaceAccount<'info, TokenAccount>,
    #[account(
        mut,
        constraint = seller.key() == listing.seller
    )]
    /// CHECK: Ensure seller account is same as listing's seller
    // the account that will receive funds from buyer during purchase
    pub seller: AccountInfo<'info>,
    #[account(
        seeds = [b"marketplace"],
        bump = marketplace.bump,
    )]
    // The NFT marketplace
    pub marketplace: Account<'info, Marketplace>,
    #[account(
        mut,
        seeds = [b"protocol_treasury", marketplace.key().as_ref()],
        constraint = protocol_treasury.key() == marketplace.key(),
        bump
    )]
    /// CHECK: This account is used for protocol fees collection
    // the account that will receive funds from buyer during purchase
    pub protocol_treasury: AccountInfo<'info>,
    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
}


impl<'info> BuyNft<'info> {
    pub fn buy_nft(&mut self) -> Result<()> {
        require!(self.listing.on_sale, NfxError::ListingNotOnSale);
        // valid seller
        require!(self.seller.key() == self.listing.seller, NfxError::UnauthorizedSeller);

        // Step 1: Transfer NFT from vault to buyer's account
        let marketplace = self.marketplace.key();
        let seller = self.seller.key();
        let nft_mint = self.nft_mint.key();
        let nft_listing_seeds: &[&[u8]] = &[
            b"listing",
            seller.as_ref(),
            marketplace.as_ref(),
            nft_mint.as_ref(),
            &[self.listing.bump],
        ];
        let signer = &[nft_listing_seeds];

        let cpi_ctx = CpiContext::new_with_signer(
            self.token_program.to_account_info(),
            TransferChecked {
                from: self.vault.to_account_info(),
                mint: self.nft_mint.to_account_info(),
                to: self.buyer_token_account.to_account_info(),
                authority: self.listing.to_account_info(),
            },
            signer,
        );
        transfer_checked(cpi_ctx, 1, self.nft_mint.decimals)?;

        // Step 2: Calculate protocol and seller fees and transfer funds
        let protocol_fee = (self.marketplace.fee_rate as u64)
            .checked_mul(self.listing.price)
            .ok_or(NfxError::MathOverflow)?
            .checked_div(100)
            .ok_or(NfxError::MathOverflow)?;

        let seller_fee = self.listing.price
            .checked_sub(protocol_fee)
            .ok_or(NfxError::MathOverflow)?;

        // Pay fee to protocol treasury
        let transfer_to_protocol_ctx = CpiContext::new(
            self.system_program.to_account_info(),
            Transfer {
                from: self.buyer.to_account_info(),
                to: self.protocol_treasury.to_account_info(),
            },
        );
        transfer(transfer_to_protocol_ctx, protocol_fee)?;

        // PAY Seller
        let transfer_to_seller_ctx = CpiContext::new(
            self.system_program.to_account_info(),
            Transfer {
                from: self.buyer.to_account_info(),
                to: self.seller.to_account_info(),
            },
        );
        transfer(transfer_to_seller_ctx, seller_fee)?;

        // After sale, mark as not on sale
        self.listing.on_sale = false;

        Ok(())
    }
}