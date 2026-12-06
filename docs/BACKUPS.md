# Database backups

The Supabase free plan keeps no backups. Until the live project is on a paid plan (Pro keeps 7 daily backups;
point-in-time recovery is a further add-on — https://supabase.com/pricing), these scripts are the only way back.
They are a stopgap, not a replacement: they are only as recent as the last run.

Both need the PostgreSQL client tools (`pg_dump`, `pg_restore`, `psql`), same major version as the server or newer.
Use the direct (port 5432) address, not the pooled one.

## Take a copy (reads only)

```bash
DIRECT_URL='postgresql://…' scripts/backup-database.sh --confirm-host <db-host>:5432
```

Copies go to `~/wgc-backups`. They contain donor data: encrypted disk, a second copy somewhere else, never in git,
never as a public build artifact. Take one before any schema change or one-time data script, and daily otherwise.

## Restore into an empty database

```bash
TARGET_URL='postgresql://…' scripts/restore-database.sh ~/wgc-backups/<file>.dump --confirm-host <db-host>:5432
```

It refuses a database that already has tables. Practise this once a month on a throwaway database and compare row
counts of `Church`, `Donor`, `Payment` and `GivingLink`; a backup that has never been restored is not proven.

## Not covered

Only the `public` schema (everything the app owns). Files in Supabase Storage and project settings are not included.
