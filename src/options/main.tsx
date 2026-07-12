import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import Options from './Options'
import './options.css'

const root = document.getElementById('root')
if (!root) throw new Error('找不到根节点')

createRoot(root).render(
  <StrictMode>
    <Options />
  </StrictMode>,
)
