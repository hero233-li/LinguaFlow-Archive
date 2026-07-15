import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDirectory = fileURLToPath(new URL('.', import.meta.url))

function assertStandaloneContentScript(): Plugin {
  return {
    name: 'assert-standalone-content-script',
    generateBundle(_options, bundle) {
      const contentChunk = Object.values(bundle).find(
        (item) => item.type === 'chunk' && item.isEntry && item.name === 'content',
      )
      if (!contentChunk || contentChunk.type !== 'chunk') {
        this.error('未生成 content 内容脚本入口')
      }
      if (contentChunk.imports.length > 0 || contentChunk.dynamicImports.length > 0) {
        this.error(
          `assets/content.js 必须是可注入的独立脚本，不能引用分包：${[
            ...contentChunk.imports,
            ...contentChunk.dynamicImports,
          ].join(', ')}`,
        )
      }
    },
  }
}

export default defineConfig({
  plugins: [react(), assertStandaloneContentScript()],
  publicDir: 'public',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        popup: resolve(rootDirectory, 'popup.html'),
        options: resolve(rootDirectory, 'options.html'),
        imageExport: resolve(rootDirectory, 'image-export.html'),
        helperInstall: resolve(rootDirectory, 'helper-install.html'),
        background: resolve(rootDirectory, 'src/background.ts'),
        content: resolve(rootDirectory, 'src/content.ts'),
      },
      output: {
        entryFileNames: (chunk) =>
          chunk.name === 'background' || chunk.name === 'content'
            ? 'assets/[name].js'
            : 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
})
