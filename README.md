# AARVIKA: deploy from Android (use Chrome)

This is a new Worker (`aarvika-store`), so your current site is not overwritten. Test it before moving your domain.

1. **GitHub:** create a private repository. Add `worker.js`, `wrangler.toml`, `schema.sql` and `public/index.html` (type that full name to create the folder).
2. **Cloudflare > D1:** create `aarvika`, run `schema.sql` in its Console, and paste the database ID into `wrangler.toml`.
3. **Cloudflare > Workers & Pages > Create:** import the repository and deploy.
4. **Worker > Settings > Variables and Secrets:** add all of these as *Secrets*:
   - `SHOPIFY_DOMAIN` (yourstore.myshopify.com)
   - `SHOPIFY_STOREFRONT_TOKEN` (from the Headless channel)
   - `SHOPIFY_CLIENT_ID`, `SHOPIFY_CLIENT_SECRET` (app with `write_orders`), or an existing `SHOPIFY_ADMIN_TOKEN`
   - `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_ENV` (`sandbox` first, then `production`)
   - `ADMIN_EMAIL`, `ACCESS_TEAM_DOMAIN` (yourteam.cloudflareaccess.com), `ACCESS_AUD`
5. **Admin login:** in Cloudflare Zero Trust, add Google as a login method. Create a self-hosted Access application for path `/admin*` on your Worker's domain, allowing only your email. Copy its AUD tag into `ACCESS_AUD`.
6. **Cashfree:** add webhook `https://YOUR-DOMAIN/api/webhook` (payment success, failed, refund, payment links). Whitelist your domain and enable Payment Links.
7. **Shopify:** publish products to the Headless channel. Create collections with handles `kurtis`, `chudidhar-sets`, `sarees`, `dresses`, `co-ord-sets`, `best-sellers`, `featured`.

## Test in sandbox before going live
- Website order: success, failure, and closing the payment page.
- WhatsApp order: create a link at `/admin` and pay it.
- Shopify shows one order per payment and stock drops once.

## Daily use
Products, prices, stock, tracking and cancellations: Shopify app. Payment links and payment status: `/admin`. Refunds: Cashfree dashboard (restock in Shopify; check WhatsApp-link refunds manually).
