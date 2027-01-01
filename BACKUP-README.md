# Production-source backup
Captured 2027-01-01; verified file content against deployed source SHA-1 before redactions.
Connection settings, publishable API keys and bank account numbers replaced with placeholders where present. Restore through authorized separate configuration. Do not commit secrets, financial records, customer records, or credentials. This is source and static assets only; no live database backup or production change.

2027-01-01: JSON v2 includes transaction rows and catalog settings, and catalog cloud sync uses the owner-only settings table. Apply database/koto_finance_settings_cloud.sql once to your authorized Supabase project. Keep actual cloud connection configuration out of this public repository.
