use anchor_lang::prelude::*;

#[account]
#[derive(InitSpace)]
pub struct Marketplace {
    // authority of the marketplace
    pub admin: Pubkey,
    // convenience fee for the protocol
    pub fee_rate: u8,
    pub bump: u8,
    pub treasury_bump: u8,
}
