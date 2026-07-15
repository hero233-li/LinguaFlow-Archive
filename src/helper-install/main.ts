import './style.css'

const extensionId = chrome.runtime.id
const command = `./mac-helper/scripts/build-and-install.sh ${extensionId}`
const commandElement = document.querySelector<HTMLElement>('#install-command')
const extensionElement = document.querySelector<HTMLElement>('#extension-id')
const copyButton = document.querySelector<HTMLButtonElement>('#copy-command')
const copyExtensionButton = document.querySelector<HTMLButtonElement>('#copy-extension-id')
const downloadButton = document.querySelector<HTMLButtonElement>('#download-helper')
if (commandElement) commandElement.textContent = command
if (extensionElement) extensionElement.textContent = extensionId
copyButton?.addEventListener('click', async () => {
    await navigator.clipboard.writeText(command)
    copyButton.textContent = '已复制'
})
copyExtensionButton?.addEventListener('click', async () => {
    await navigator.clipboard.writeText(extensionId)
    copyExtensionButton.textContent = '已复制'
})
downloadButton?.addEventListener('click', () => {
    void chrome.tabs.create({url: 'https://github.com/hero233-li/LinguaFlow-Archive/releases'})
})
