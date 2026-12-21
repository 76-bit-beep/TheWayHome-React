
import {StrictMode} from 'react'
import {createRoot} from 'react-dom/client'
import './index.css'

const isAdminPage = /^\/admin(?:\/|$)/.test(window.location.pathname)

const loadPage = async () => {
  if (import.meta.env.MODE === 'preview' && /\/admin(?:\/|$)/i.test(window.location.pathname)) {
    document.getElementById('root').textContent = 'Admin access is unavailable in preview mode.'
    return
  }
  const {default: Page} = import.meta.env.MODE !== 'preview' && isAdminPage
    ? await import('./components/AdminLogin.jsx')
    : await import('./App.jsx')

  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <Page />
    </StrictMode>
  )
}

loadPage()
