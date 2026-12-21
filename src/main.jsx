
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
      {import.meta.env.MODE==='owner-review' && <div style={{background:'#9d1c24',color:'white',textAlign:'center',
        padding:'12px 6px',fontWeight:800,fontSize:'clamp(16px,3vw,21px)',position:'sticky',top:0,zIndex:100}}>
        TEST ENVIRONMENT — NOT LIVE
      </div>}
      <Page />
    </StrictMode>
  )
}

loadPage()
