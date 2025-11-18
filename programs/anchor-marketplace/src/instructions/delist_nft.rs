use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{transfer_checked, Token, TransferChecked},
    token_interface::{Mint, TokenAccount},
};

use crate::{Listing, Marketplace, error::NfxError};

pub fn handler(ctx: Context<DelistNft>) -> Result<()> {
    ctx.accounts.delist_nft()?;
    Ok(())
}

#[derive(Accounts)]
pub struct DelistNft<'info> {
    #[account(mut)]
    pub seller: Signer<'info>,
    pub nft_mint: InterfaceAccount<'info, Mint>,
    #[account(
        mut,
        seeds =[b"listing", seller.key().as_ref(), marketplace.key().as_ref(), nft_mint.key().as_ref()],
        bump,
        close = seller
    )]
    pub listing: Account<'info, Listing>,
    #[account(
        seeds = [b"marketplace"],
        bump = marketplace.bump,
    )]
    pub marketplace: Account<'info, Marketplace>,
    #[account(
        mut,
        associated_token::mint = nft_mint,
        associated_token::authority = listing,
    )]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    #[account(
        mut,
        associated_token::mint = nft_mint,
        associated_token::authority = seller,
    )]
    pub seller_token_account: InterfaceAccount<'info, TokenAccount>,
    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
}

impl<'info> DelistNft<'info> {
    pub fn delist_nft(&mut self) -> Result<()> {
        // TODO: add cancellation fee delisting - to reduce misuse of protocol
        // must be on sale to mark as not for sale
        require!(self.listing.on_sale, NfxError::ListingNotOnSale);
        // valid seller
        require!(self.seller.key() == self.listing.seller, NfxError::UnauthorizedSeller);

        let marketplace = self.marketplace.key();
        let seller = self.seller.key();
        let nft_mint = self.nft_mint.key();
        let listing_seeds: &[&[u8]] = &[
            b"listing",
            seller.as_ref(),
            marketplace.as_ref(),
            nft_mint.as_ref(),
            &[self.listing.bump],
        ];
        let signer = &[listing_seeds];

        // Transfer the NFT back to seller
        let cpi_ctx = CpiContext::new_with_signer(
            self.token_program.to_account_info(),
            TransferChecked {
                from: self.vault.to_account_info(),
                mint: self.nft_mint.to_account_info(),
                to: self.seller_token_account.to_account_info(),
                authority: self.listing.to_account_info(),
            },
            signer,
        );

        // Transfer the NFT back to seller
        transfer_checked(cpi_ctx, 1, self.nft_mint.decimals)?;
        Ok(())
    }
}
