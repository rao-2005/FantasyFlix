import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.tsx'
import DeviceGuard from './components/DeviceGuard.tsx'
import './index.css'

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <DeviceGuard>
      <App />
    </DeviceGuard>
  </React.StrictMode>,
)
