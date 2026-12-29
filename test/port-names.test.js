'use strict'

// Runs midi.js against a fake `midi` module, so no real MIDI ports or saved settings are touched.
const { test, beforeEach, afterEach, mock } = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const { EventEmitter } = require('node:events')

const realPlatform = process.platform
const realLoad = Module._load
const midiPath = require.resolve('../midi.js')

let outputs, inputs, openInputs, virtualInput, sent, fetched, settings, midi

// The names RtMidi gives on Linux. The address is made to depend on the order, so reordering changes it.
const alsa = (names) => names.map((name, i) => `${name}:${name} MIDI 1 ${20 + i * 4}:0`)

class FakePort extends EventEmitter {
	getPortCount() {
		return this.ports().length
	}
	getPortName(i) {
		return this.ports()[i]
	}
	openPort(i) {
		this.name = this.ports()[i]
	}
	isPortOpen() {
		return this.name !== undefined
	}
	closePort() {
		this.name = undefined
	}
	openVirtualPort() {}
	ignoreTypes() {}
}

class Output extends FakePort {
	ports() {
		return outputs
	}
	sendMessage(message) {
		sent.push([this.name, message])
	}
}

class Input extends FakePort {
	ports() {
		return inputs
	}
	openPort(i) {
		super.openPort(i)
		openInputs.set(this.name, this)
	}
	closePort() {
		openInputs.delete(this.name)
		super.closePort()
	}
	openVirtualPort() {
		virtualInput = this
	}
}

const fakes = {
	midi: { Input, Output },
	'./config.js': { get: (key) => structuredClone(settings[key]), set: (key, value) => (settings[key] = value) },
	'./notifications.js': { showNotification() {} },
	'./contextmenu.js': { buildContextMenu() {} },
}

function start(platform, { outs = [], ins = [], triggers = [], disabledInputs = [] }) {
	Object.defineProperty(process, 'platform', { value: platform })
	outputs = outs
	inputs = ins
	settings = { triggers, disabledInputs }
	midi = require(midiPath)
	midi.startMIDI()
	mock.timers.tick(1000) // get past the cold start and drain periods
}

function rescan(names) {
	inputs = names
	midi.refreshPorts(false)
	mock.timers.tick(1000)
}

function send(midiport) {
	let result
	midi.sendMIDI({ midiport, midicommand: 'noteon', channel: 0, note: 60, velocity: 100 }, (r) => (result = r.result))
	return result
}

// Plays a note into an open input and returns the URLs of the triggers it fired
function play(inputName) {
	return playInto(openInputs.get(inputName))
}

function playInto(input) {
	fetched = []
	input.emit('message', 0, [0x90, 60, 100])
	mock.timers.tick(1000)
	return fetched
}

const trigger = (midiport, url = 'http://test/') => ({
	id: url,
	midiport,
	midicommand: 'noteon',
	channel: 0,
	note: 60,
	velocity: '*',
	actiontype: 'http',
	url,
})

const openNames = () => [...openInputs.keys()].sort()

beforeEach(() => {
	openInputs = new Map()
	sent = []
	fetched = []
	global.MIDIRelaysLog = []
	delete require.cache[midiPath]
	Module._load = (request, ...args) => fakes[request] ?? realLoad(request, ...args)
	mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 })
	mock.method(global, 'fetch', async (url) => fetched.push(url))
	mock.method(console, 'log', () => {})
	mock.method(console, 'warn', () => {})
})

afterEach(() => {
	Module._load = realLoad
	Object.defineProperty(process, 'platform', { value: realPlatform })
	mock.timers.reset()
	mock.restoreAll()
})

test('Linux: sending follows a device whose address changed', () => {
	start('linux', { outs: alsa(['Synth', 'Pad']) })
	const saved = 'Pad:Pad MIDI 1 24:0'
	assert.equal(send(saved), 'midi-sent-successfully')
	outputs = alsa(['New device', 'Synth', 'Pad'])
	assert.equal(send(saved), 'midi-sent-successfully')
	outputs = alsa(['Pad', 'Synth'])
	assert.equal(send(saved), 'midi-sent-successfully')
	assert.deepEqual(
		sent.map(([name]) => name),
		['Pad:Pad MIDI 1 24:0', 'Pad:Pad MIDI 1 28:0', 'Pad:Pad MIDI 1 20:0'],
	)
})

test('Linux: a name saved before 3.6.0 (only the port part) still sends', () => {
	start('linux', { outs: alsa(['Synth', 'Pad']) })
	assert.equal(send('Pad MIDI 1'), 'midi-sent-successfully')
	assert.equal(sent[0][0], 'Pad:Pad MIDI 1 24:0')
	assert.equal(send('MIDI 1'), 'invalid-midi-port')
	assert.equal(send('Pad MIDI 2'), 'invalid-midi-port')
})

test('Linux: duplicate names need an exact match', () => {
	start('linux', { outs: alsa(['Pad', 'Pad']) })
	assert.equal(send('Pad:Pad MIDI 1 24:0'), 'midi-sent-successfully')
	assert.equal(sent[0][0], 'Pad:Pad MIDI 1 24:0')
	assert.equal(send('Pad MIDI 1'), 'invalid-midi-port')
	assert.equal(send('Pad:Pad MIDI 1 28:0'), 'invalid-midi-port')
	assert.equal(sent.length, 1)
})

test('missing and invalid port names are rejected', () => {
	start('linux', { outs: [...alsa(['Synth']), ': 24:0'] })
	for (const name of ['Other', '', undefined, null, 5, alsa(['Synth'])]) assert.equal(send(name), 'invalid-midi-port')
	assert.equal(sent.length, 0)
})

for (const platform of ['win32', 'darwin']) {
	test(`${platform}: a number at the end is part of the device name`, () => {
		const triggers = [trigger('Bus 2', 'http://2/'), trigger('Bus', 'http://bus/'), trigger('Bus 1', 'http://1/')]
		start(platform, { outs: ['Bus 1'], ins: ['Bus 1'], triggers, disabledInputs: ['Bus 2'] })
		for (const name of ['Bus 2', 'Bus', 'Bus 1 0']) assert.equal(send(name), 'invalid-midi-port')
		assert.equal(send('Bus 1'), 'midi-sent-successfully')
		mock.timers.tick(1000)
		assert.equal(midi.isInputDisabled('Bus 1'), false)
		assert.deepEqual(play('Bus 1'), ['http://1/'])
	})

	test(`${platform}: names survive reordering, and the last of identical outputs is used`, () => {
		start(platform, {
			outs: ['Synth', 'Pad'],
			ins: ['Synth', 'Pad'],
			triggers: [trigger('Pad')],
			disabledInputs: ['Synth'],
		})
		outputs = ['Pad', 'Synth', 'Pad']
		rescan(['Pad', 'New device', 'Synth'])
		const openPort = mock.method(Output.prototype, 'openPort')
		assert.equal(send('Pad'), 'midi-sent-successfully')
		assert.deepEqual(openPort.mock.calls[0].arguments, [2])
		mock.timers.tick(1000)
		assert.deepEqual(play('Pad'), ['http://test/'])
		assert.deepEqual(openNames(), ['New device', 'Pad'])
	})
}

test('Linux: triggers follow a renumbered input and work with old names', () => {
	const triggers = [
		trigger('Pad:Pad MIDI 1 20:0', 'http://new/'),
		trigger('Pad MIDI 1', 'http://old/'),
		trigger('Synth:Synth MIDI 1 24:0', 'http://synth/'),
	]
	start('linux', { ins: alsa(['Pad', 'Synth']), triggers })
	assert.deepEqual(play('Pad:Pad MIDI 1 20:0'), ['http://new/', 'http://old/'])
	rescan(alsa(['Synth', 'New device', 'Pad']))
	assert.deepEqual(play('Pad:Pad MIDI 1 28:0'), ['http://new/', 'http://old/'])
	assert.deepEqual(play('Synth:Synth MIDI 1 20:0'), ['http://synth/'])
	assert.deepEqual(play('New device:New device MIDI 1 24:0'), [])
	assert.deepEqual(settings.triggers, triggers) // saved names are left alone
})

test('Linux: triggers on duplicate names only fire for the exact input', () => {
	const triggers = [trigger('Pad:Pad MIDI 1 24:0', 'http://1/'), trigger('Pad MIDI 1', 'http://old/')]
	start('linux', { ins: alsa(['Pad', 'Pad']), triggers })
	assert.deepEqual(play('Pad:Pad MIDI 1 20:0'), [])
	assert.deepEqual(play('Pad:Pad MIDI 1 24:0'), ['http://1/'])
})

test('Linux: adding or updating a trigger opens the input its name refers to', () => {
	for (const save of ['addTrigger', 'updateTrigger']) {
		delete require.cache[midiPath]
		openInputs.clear()
		start('linux', { ins: alsa(['Synth', 'Pad']), disabledInputs: ['Pad MIDI 1'] })
		assert.deepEqual(openNames(), ['Synth:Synth MIDI 1 20:0'])
		midi[save](trigger('Pad:Pad MIDI 1 20:0'))
		assert.deepEqual(openNames(), ['Pad:Pad MIDI 1 24:0', 'Synth:Synth MIDI 1 20:0'])
	}
})

test('Linux: a disabled input stays disabled when renumbered, and can be enabled again', () => {
	const pad = 'Pad:Pad MIDI 1 24:0'
	const synth = 'Synth:Synth MIDI 1 20:0'
	for (const saved of ['Pad:Pad MIDI 1 20:0', 'Pad MIDI 1']) {
		delete require.cache[midiPath]
		openInputs.clear()
		start('linux', { ins: alsa(['Pad', 'Synth']), disabledInputs: [saved] })
		assert.deepEqual(openNames(), ['Synth:Synth MIDI 1 24:0'])
		rescan(alsa(['Synth', 'Pad']))
		assert.deepEqual(openNames(), [synth])
		assert.equal(midi.isInputDisabled(pad), true)

		midi.toggleInputDisabled(pad)
		assert.deepEqual(settings.disabledInputs, [])
		assert.deepEqual(openNames(), [pad, synth])

		midi.toggleInputDisabled(pad)
		assert.deepEqual(settings.disabledInputs, [pad])
		assert.deepEqual(openNames(), [synth])
	}
})

test('Linux: disabling one of two duplicate names leaves the other on', () => {
	start('linux', { ins: alsa(['Pad', 'Pad']), disabledInputs: ['Pad:Pad MIDI 1 24:0'] })
	assert.deepEqual(openNames(), ['Pad:Pad MIDI 1 20:0'])
})

// How RtMidi lists the app's own virtual port on Linux: under a different client in each direction
const linuxOwnInput = 'RtMidi Output Client:midi-relay 128:0'
const linuxOwnOutput = 'RtMidi Input Client:midi-relay 129:0'

test('Linux: messages sent to the virtual port fire its triggers', () => {
	const triggers = [
		trigger('midi-relay', 'http://old/'),
		trigger('RtMidi Output Client:midi-relay 130:0', 'http://listed/'), // as saved by the trigger page, before a restart
		trigger('Pad:Pad MIDI 1 20:0', 'http://pad/'),
	]
	start('linux', { ins: ['Pad:Pad MIDI 1 20:0', linuxOwnInput], triggers })
	assert.ok(global.MIDI_INPUTS.some((port) => port.name === linuxOwnInput)) // what the trigger page offers
	assert.deepEqual(playInto(virtualInput), ['http://old/', 'http://listed/'])
})

test('macOS: a message sent to the virtual port fires its trigger once', () => {
	start('darwin', { ins: ['midi-relay'], triggers: [trigger('midi-relay')] })
	assert.deepEqual(playInto(virtualInput), ['http://test/'])
})

test('macOS and Linux: a message the app sends to its own virtual port does not fire triggers', () => {
	for (const [platform, outs, ins] of [
		['darwin', ['midi-relay'], ['midi-relay']],
		['linux', [linuxOwnOutput], [linuxOwnInput]],
	]) {
		delete require.cache[midiPath]
		start(platform, { outs, ins, triggers: [trigger('midi-relay')] })
		assert.equal(send('midi-relay'), 'midi-sent-successfully')
		assert.deepEqual(playInto(virtualInput), [], platform)
		assert.deepEqual(playInto(virtualInput), ['http://test/'], platform) // more than 300 ms later
	}
})
