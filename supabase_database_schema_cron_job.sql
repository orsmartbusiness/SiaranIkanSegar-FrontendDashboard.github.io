-- ============================================================================
-- SKEMA DATABASE: SIARAN IKAN SEGAR (PostgreSQL / Supabase)
-- Jalankan file ini di menu SQL Editor pada dashboard Supabase Anda.
-- ============================================================================

-- 1. Aktifkan ekstensi UUID & pg_cron (penjadwal otomatis)
create extension if not exists "pgcrypto";
create extension if not exists "pg_cron";

-- 2. Tabel Kontak Reseller / Langganan
create table if not exists public.resellers (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references auth.users(id) on delete cascade,
  nama text not null,
  no_wa text not null, -- Format internasional tanpa +, misal: 6281234567890
  kategori text not null default 'Eceran' check (kategori in ('Besar', 'Warung', 'Eceran')),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- 3. Tabel Jadwal & Riwayat Broadcast WhatsApp
create table if not exists public.broadcasts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references auth.users(id) on delete cascade,
  judul_tangkapan text not null,
  isi_pesan text not null, -- Mendukung placeholder [Nama] untuk personalisasi anti-spam
  foto_url text, -- URL publik foto hasil tangkapan di Supabase Storage (bucket: fish-photos)
  target_kategori text not null default 'Semua' check (target_kategori in ('Semua', 'Besar', 'Warung', 'Eceran')),
  jadwal_kirim timestamptz not null,
  status text not null default 'scheduled' check (status in ('scheduled', 'sent', 'failed', 'cancelled')),
  sent_count integer not null default 0,
  error_log text,
  created_at timestamptz not null default now()
);

-- Tambahkan kolom foto_url jika tabel broadcasts sudah ada sebelumnya
alter table public.broadcasts add column if not exists foto_url text;

-- 3b. Tabel Pengaturan WhatsApp Gateway per Pedagang (Multi-Tenant / SaaS)
create table if not exists public.user_settings (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  wa_gateway_token text not null default '',
  updated_at timestamptz not null default now()
);

-- 4. Index agar pengecekan Cron setiap menit sangat cepat
create index if not exists idx_broadcasts_due
  on public.broadcasts (status, jadwal_kirim)
  where status = 'scheduled';

create index if not exists idx_resellers_kategori
  on public.resellers (kategori, is_active);

-- 5. Row Level Security (RLS) - Setiap pedagang hanya melihat datanya sendiri
alter table public.resellers enable row level security;
alter table public.broadcasts enable row level security;
alter table public.user_settings enable row level security;

create policy "Owner can manage own resellers"
  on public.resellers for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

create policy "Owner can manage own broadcasts"
  on public.broadcasts for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

create policy "Owner can manage own settings"
  on public.user_settings for all
  to authenticated
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

-- 6. Contoh Cron Job (Ganti URL dan ANON_KEY sesuai project Supabase Anda)
-- Mengecek setiap 1 menit dan memanggil Edge Function send-broadcast
/*
select cron.schedule(
  'kirim-siaran-ikan-tiap-menit',
  '* * * * *',
  $$
  select net.http_post(
    url := 'https://PROJECT_REF.supabase.co/functions/v1/send-broadcast',
    headers := '{"Content-Type": "application/json", "Authorization": "Bearer YOUR_SERVICE_ROLE_KEY"}'::jsonb,
    body := '{}'::jsonb
  );
  $$
);
*/
