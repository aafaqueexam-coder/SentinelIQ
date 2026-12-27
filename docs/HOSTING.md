# Hosting SentinelIQ

This guide puts SentinelIQ on your own Linux server with HTTPS and daily database
backups. To try it on your own computer first, use the
[setup guide](SETUP.md#quick-start).

## What you need

- A Linux server with 2 GB of memory or more, 10 GB of free disk space, and
  [Docker with the Compose plugin](https://docs.docker.com/engine/install/)
- A domain that you own, such as `example.com`. SentinelIQ gets an address below
  it, such as `sentineliq.example.com`
- A Clerk account. Clerk's live keys only work with your own domain

## 1. Point the address to your server

At the company where you bought the domain, add an `A` record for
`sentineliq.example.com` with the IP address of your server.

Open ports 80 and 443 in the server's firewall. Nothing else needs to be open:
the database cannot be reached from outside.

## 2. Get live Clerk keys

1. In the Clerk dashboard, create a **production instance** for your domain.
2. Add the DNS records that Clerk shows you, and wait until Clerk has checked them.
3. If people sign in with Google or GitHub, enter your own login details for
   those services in Clerk. The shared ones only work for testing.
4. Copy the two keys, which start with `pk_live_` and `sk_live_`.

People who signed up with your test keys must sign up again.

## 3. Fill in the settings

On the server:

```bash
git clone https://github.com/aafaqueexam-coder/SentinelIQ.git
```

```bash
cd SentinelIQ && cp .env.example .env && chmod 600 .env
```

Then edit `.env`:

| Setting | Value |
|---------|-------|
| `DOMAIN` | `sentineliq.example.com`, without `https://` |
| `POSTGRES_PASSWORD` | The result of `openssl rand -hex 32` |
| `CREDENTIALS_ENCRYPTION_KEY` | The result of running `openssl rand -hex 32` again |
| `CLERK_PUBLISHABLE_KEY`, `VITE_CLERK_PUBLISHABLE_KEY` | Your `pk_live_` key |
| `CLERK_SECRET_KEY` | Your `sk_live_` key |
| `PLATFORM_ADMIN_EMAILS` | Your own email address |

Everything else is optional and explained in the file. **Keep a copy of `.env` in a
safe place outside the server**, such as a password manager. Without
`CREDENTIALS_ENCRYPTION_KEY`, the Wazuh passwords in a backup cannot be read.

## 4. Start

```bash
docker compose up -d --build --wait
```

The first start takes a few minutes. It creates the database tables and gets a free
HTTPS certificate, which is renewed automatically. Open
`https://sentineliq.example.com` and sign up with the email address from
`PLATFORM_ADMIN_EMAILS`.

If the page does not open, check that the address points to your server, then look
at the messages:

```bash
docker compose logs website server
```

## Updating

Make a backup first, then get the new version and start it:

```bash
docker compose exec backup sh /backup.sh now
```

```bash
git pull && docker compose up -d --build --wait
```

This also updates the database tables. If an update would delete data, it stops
with an error, and the database stays as it was.

## Backups

The database is saved in the `backups` folder on every start and then once a day.
Copies older than 14 days are deleted. They hold all your security data, and only
the administrator of the server can read them.

**These copies are on the same server.** Copy the folder to another place
regularly, or you lose everything if the server breaks.

To go back to a copy, stop the server, restore the file and start again. This
**replaces everything** that is in the database now:

```bash
docker compose stop server backup
```

```bash
docker compose run --rm --no-deps --entrypoint pg_restore backup --clean --if-exists --single-transaction --dbname postgres /backups/FILE.dump
```

```bash
docker compose up -d --wait
```

## Good to know

- **Wazuh** must be reachable from this server. Port 55000, and 9200 for alerts, are
  usually closed, so open them only for this server's IP address.
- **An AI model on the same server** has the address
  `http://host.docker.internal:11434/v1` in `AI_BASE_URL`, instead of `localhost`.
  It must accept connections from Docker: Ollama needs `OLLAMA_HOST=0.0.0.0`. Then
  keep port 11434 closed in the firewall.
- **After a change in `.env`**, run the command from step 4 again. Do not change
  `POSTGRES_PASSWORD` after the first start, because the database keeps the first one.
- **Run only one copy** of SentinelIQ per database.
