import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './index.css'
import { applyTheme, rememberedTheme } from './config/themes'

// Paint the public website in the last theme this browser saw (the saved theme is
// re-read from Supabase right after); the admin area never uses a theme.
if (!/\/admin(\/|$)/.test(window.location.pathname + window.location.hash)) applyTheme(rememberedTheme())

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
