AARVIKA setup
1. Put index.html and the functions folder in your GitHub repository (drag and drop on Cloudflare will not run functions).
2. Cloudflare project > Settings > Variables and Secrets, add:
   CF_ID, CF_SECRET (as Secret), CF_ENV = sandbox, SHEET_URL (Apps Script URL, optional)
3. Redeploy and place a test order. Then use live keys and set CF_ENV = production, and redeploy.
Change prices in BOTH index.html and functions/api/pay.js.
