import { createApp } from './app.ts'
import { connect } from './link.ts'

createApp(document.body, connect(`${location.origin.replace(/^http/, 'ws')}/ws`))
