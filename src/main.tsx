import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.tsx'
import DeviceGuard from './components/DeviceGuard.tsx'
import UpdateGate from './components/UpdateGate.tsx'
import './index.css'
import './store/effectsStore'

// If Chromium has no GPU compositing (e.g. a VM without a graphics driver), flag it so the CSS
// can drop backdrop blur. With a working GPU nothing changes.
;(async () => {
  try {
    const st = await (window as any).gpuAPI?.getStatus?.()
    const f = st?.features ?? {}
    const software =
      (f.gpu_compositing && f.gpu_compositing !== 'enabled') ||
      (f.rasterization && f.rasterization !== 'enabled' && f.gpu_compositing !== 'enabled')
    if (software) document.documentElement.dataset.gpu = 'software'
    console.info('[GPU]', f)
  } catch {}
})()

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <UpdateGate>
      <DeviceGuard>
        <App />
      </DeviceGuard>
    </UpdateGate>
  </React.StrictMode>,
)
