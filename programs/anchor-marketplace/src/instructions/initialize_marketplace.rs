use anchor_lang::prelude::*;

use crate::{error::MarketplaceError, Marketplace};

pub fn handler(ctx: Context<InitializeMarketplace>, fee_rate: u8) -> Result<()> {
    require!(fee_rate <= 100, MarketplaceError::InvalidFeeRate);
    let marketplace = &mut ctx.accounts.marketplace;
    marketplace.admin = ctx.accounts.admin.key();
    marketplace.fee_rate = fee_rate;
    marketplace.bump = ctx.bumps.marketplace;
    marketplace.treasury_bump = ctx.bumps.treasury;

    msg!("Marketplace initialized successfully");
    Ok(())
}

#[derive(Accounts)]
pub struct InitializeMarketplace<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,

    #[account(
        init,
        payer = admin,
        space = 8 + Marketplace::INIT_SPACE,
        seeds = [b"marketplace"],
        bump
    )]
    pub marketplace: Account<'info, Marketplace>,

    // where fees are collected
    #[account(
        seeds = [b"protocol_treasury", marketplace.key().as_ref()],
        bump
    )]
    pub treasury: SystemAccount<'info>,

    pub system_program: Program<'info, System>,
}
