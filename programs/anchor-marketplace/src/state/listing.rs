use anchor_lang::prelude::*;

#[account]
#[derive(InitSpace)]
pub struct Listing {
    // authority of the marketplace
    pub seller: Pubkey,
    // price of the listing
    pub price: u64,
    // mint of the NFT
    pub nft_mint: Pubkey,
    // bump of the listing
    pub bump: u8,
    pub on_sale: bool,
}
