import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import ImageExportView from './ImageExportView'
import './image-export.css'

const root = document.getElementById('root')
if (!root) throw new Error('找不到图片导出页面根节点')

createRoot(root).render(
    <StrictMode>
        <ImageExportView />
    </StrictMode>,
)
