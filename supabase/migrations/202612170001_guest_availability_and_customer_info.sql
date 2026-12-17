-- Migration: Add guest_available on menu_items and customer_name / customer_phone on orders
-- Safe, additive, idempotent migration.

ALTER TABLE public.menu_items
  ADD COLUMN IF NOT EXISTS guest_available boolean NOT NULL DEFAULT true;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS customer_name text,
  ADD COLUMN IF NOT EXISTS customer_phone text;

NOTIFY pgrst, 'reload schema';
