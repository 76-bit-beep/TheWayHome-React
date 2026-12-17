export function financeTarget({MODE, DEV, PROD, VITE_PRODUCTION_FINANCE} = {}) {
  const review = MODE === 'owner-review'
  const local = DEV === true && !PROD && (review || MODE === 'finance')
  const production = PROD === true && !DEV && ['production','live'].includes(MODE)
    && VITE_PRODUCTION_FINANCE === 'true'
  if (!local && !production && !(review && PROD === true && !DEV)) return null
  return {
    project: local ? 'demo-thewayhome' : 'thewayhome-f20bd',
    region: review || production ? 'africa-south1' : 'us-central1',
    callable: review ? 'ownerreview' : production ? 'productionfinance' : 'financialOperation',
    emulatorPort: local ? (review ? 15003 : 5002) : null
  }
}
