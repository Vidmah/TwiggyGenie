import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App apiUrl={import.meta.env.VITE_TWIGGY_API_URL} assetBase={import.meta.env.BASE_URL} />
  </React.StrictMode>,
)
