use anchor_lang::prelude::*;

#[error_code]
pub enum NfxError {
  #[msg("Fee rate must be between 0 and 100%")]
  InvalidFeeRate,

  #[msg("Invalid price")]
  InvalidPrice,

  #[msg("Math overflow")]
  MathOverflow,

  #[msg("Listing not on sale")]
  ListingNotOnSale,

  #[msg("Unauthorized seller")]
  UnauthorizedSeller,
}