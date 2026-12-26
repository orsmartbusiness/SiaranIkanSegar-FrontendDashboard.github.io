# ============================================================================

# GITHUB ACTIONS: AUTO-DEPLOY SUPABASE EDGE FUNCTION

# Otomatis deploy fungsi 'send-broadcast' setiap kali ada push ke branch main

# pada folder supabase/functions/

# ============================================================================

name: Deploy Supabase Functions

on:
push:
branches:

* main
  paths:

* "supabase/functions/"
  workflow_dispatch: # Memungkinkan Anda menjalankan deploy manual lewat tab Actions di GitHub

jobs:
deploy:
runs-on: ubuntu-latest

```
steps:
  - name: Checkout Repository
    uses: actions/checkout@v4

  - name: Setup Supabase CLI
    uses: supabase/setup-cli@v1
    with:
      version: latest

  - name: Deploy send-broadcast Edge Function
    env:
      SUPABASE_ACCESS_TOKEN: ${{ secrets.SUPABASE_ACCESS_TOKEN }}
      PROJECT_REF: ${{ secrets.SUPABASE_PROJECT_REF }}
    run: |
      supabase functions deploy send-broadcast --project-ref "$PROJECT_REF" --no-verify-jwt


```