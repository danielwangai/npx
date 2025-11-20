#![allow(deprecated)]
#![allow(unexpected_cfgs)]
pub mod constants;
pub mod error;
pub mod instructions;
pub mod state;

use anchor_lang::prelude::*;

pub use constants::*;
pub use instructions::*;
pub use state::*;

declare_id!("kKbEK94KZucWExido9XixdCh5xrxAxFM1ee77224u4p");

#[program]
pub mod nfx {
    use super::*;

    pub fn initialize_marketplace(ctx: Context<InitializeMarketplace>, fee_rate: u8) -> Result<()> {
        instructions::initialize_marketplace::handler(ctx, fee_rate)?;
        Ok(())
    }
    pub fn list_nft(ctx: Context<ListNft>, price: u64) -> Result<()> {
        instructions::list_nft::handler(ctx, price)
    }
    pub fn buy_nft(ctx: Context<BuyNft>) -> Result<()> {
        instructions::buy_nft::handler(ctx)
    }
    pub fn delist_nft(ctx: Context<DelistNft>) -> Result<()> {
        instructions::delist_nft::handler(ctx)
    }
}
