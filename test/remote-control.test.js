'use strict'

// Runs api.js over real HTTP and socket.io, with fake settings and MIDI functions.
const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const http = require('node:http')
const Module = require('node:module')

let allowControl = true
let calls = []
const record = (name) => () => calls.push(name)

const fakes = {
	'./config.js': { get: () => allowControl },
	'./notifications.js': {},
	'./util.js': {
		startUp() {},
		sendMIDI(midiObj, callback) {
			calls.push('sendMIDI')
			callback({ result: 'midi-sent-successfully' })
		},
		refreshPorts: record('refreshPorts'),
		addTrigger: record('addTrigger'),
		updateTrigger: record('updateTrigger'),
		deleteTrigger: record('deleteTrigger'),
		getMIDIOutputs: () => [],
	},
}

const realLoad = Module._load
Module._load = (id, ...rest) => fakes[id] || realLoad(id, ...rest)
let httpServer
const realListen = http.Server.prototype.listen
http.Server.prototype.listen = function (...args) {
	httpServer = this
	return realListen.apply(this, args)
}
require('../api.js').start(0)
Module._load = realLoad
http.Server.prototype.listen = realListen

const socketClient = require('../node_modules/socket.io/client-dist/socket.io.js')
let socket
after(() => {
	socket?.close()
	httpServer.close()
	httpServer.closeAllConnections()
})

test('allowControl decides whether requests have an effect, without a restart', async () => {
	if (!httpServer.listening) await once(httpServer, 'listening')
	const url = `http://127.0.0.1:${httpServer.address().port}`
	const request = async (path, method = 'GET') => (await fetch(url + path, { method })).json()

	socket = socketClient(url, { transports: ['websocket'] })
	const replies = []
	socket.on('control_status', (status) => replies.push(status))
	// events are handled in order, so the version reply means the ones before it are done
	const sendEvents = async () => {
		for (const event of ['sendmidi', 'refresh', 'trigger_add', 'trigger_update', 'trigger_delete'])
			socket.emit(event, {})
		const answered = new Promise((resolve) => socket.once('version', resolve))
		socket.emit('version')
		await answered
	}

	for (allowControl of [true, false, true]) {
		calls = []
		const rest = [
			await request('/sendmidi?midicommand=cc'),
			await request('/sendmidi', 'POST'),
			await request('/refresh'),
		]
		assert.deepEqual(await request('/control_status'), { control_status: allowControl })
		assert.deepEqual(await request('/midi_outputs'), [])
		await sendEvents()

		if (allowControl) {
			const all = ['sendMIDI', 'refreshPorts', 'addTrigger', 'updateTrigger', 'deleteTrigger']
			assert.deepEqual(calls, ['sendMIDI', 'sendMIDI', 'refreshPorts', ...all])
			assert.deepEqual(rest[0], { result: 'cc-sent-successfully' })
		} else {
			assert.deepEqual(calls, [])
			assert.deepEqual(rest, Array(3).fill({ control_status: false }))
			assert.deepEqual(replies.slice(-5), Array(5).fill(false))
		}
	}
})
