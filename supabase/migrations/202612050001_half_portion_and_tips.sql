-- Migration: Add half-portion support on menu_items and tip_paise on orders
-- Safe, additive, idempotent migration.

ALTER TABLE public.menu_items
  ADD COLUMN IF NOT EXISTS has_half boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS half_price_paise bigint CHECK (half_price_paise IS NULL OR half_price_paise >= 0);

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS tip_paise bigint NOT NULL DEFAULT 0 CHECK (tip_paise >= 0);

NOTIFY pgrst, 'reload schema';
