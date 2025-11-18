use anchor_lang::prelude::*;

#[error_code]
pub enum MarketplaceError {
  #[msg("Fee rate must be between 0 and 100%")]
  InvalidFeeRate,

  #[msg("Invalid price")]
  InvalidPrice,

  #[msg("Math overflow")]
  MathOverflow,
}