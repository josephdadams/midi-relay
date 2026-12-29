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

// Adds the number RtMidi would, given plain device names in port order
const windows = (names) => names.map((name, i) => `${name} ${i}`)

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

test('Windows: sending follows a device whose number changed', () => {
	start('win32', { outs: windows(['Synth', 'loopMIDI Port']) })
	assert.equal(send('loopMIDI Port 1'), 'midi-sent-successfully')
	outputs = windows(['New device', 'Synth', 'loopMIDI Port'])
	assert.equal(send('loopMIDI Port 1'), 'midi-sent-successfully')
	outputs = windows(['loopMIDI Port', 'Synth'])
	assert.equal(send('loopMIDI Port 1'), 'midi-sent-successfully')
	assert.deepEqual(
		sent.map(([name]) => name),
		['loopMIDI Port 1', 'loopMIDI Port 2', 'loopMIDI Port 0'],
	)
})

test('Windows: a name saved before 3.6.0 still sends', () => {
	start('win32', { outs: windows(['Synth', 'loopMIDI Port']) })
	assert.equal(send('loopMIDI Port'), 'midi-sent-successfully')
	assert.equal(sent[0][0], 'loopMIDI Port 1')
})

test('Windows: duplicate names need an exact match', () => {
	start('win32', { outs: windows(['Pad', 'Pad']) })
	assert.equal(send('Pad 1'), 'midi-sent-successfully')
	assert.equal(sent[0][0], 'Pad 1')
	assert.equal(send('Pad'), 'invalid-midi-port')
	assert.equal(send('Pad 2'), 'invalid-midi-port')
	assert.equal(sent.length, 1)
})

test('Windows: a device name that itself ends in a number is not confused with another', () => {
	start('win32', { outs: windows(['Synth', 'Synth', 'Bus', 'Bus 1']) })
	// Could be the old name of "Bus 1", or "Bus" when it was port 1
	assert.equal(send('Bus 1'), 'invalid-midi-port')
	assert.equal(send('Bus 1 0'), 'midi-sent-successfully')
	assert.equal(sent[0][0], 'Bus 1 3')
})

test('missing and invalid port names are rejected', () => {
	start('win32', { outs: windows(['Synth', '']) })
	for (const name of ['Other 0', '', undefined, null, 5, ['Synth 0']]) assert.equal(send(name), 'invalid-midi-port')
	assert.equal(sent.length, 0)
})

test('Linux: ALSA numbers are ignored, and old names were only the port part', () => {
	start('linux', { outs: ['Midi Through:Midi Through Port-0 14:0', 'USB MIDI:USB MIDI MIDI 1 24:0'] })
	for (const name of ['USB MIDI:USB MIDI MIDI 1 20:0', 'USB MIDI MIDI 1']) {
		assert.equal(send(name), 'midi-sent-successfully')
		assert.equal(sent.pop()[0], 'USB MIDI:USB MIDI MIDI 1 24:0')
	}
	assert.equal(send('MIDI 1'), 'invalid-midi-port')
	outputs = ['USB MIDI:USB MIDI MIDI 1 20:0', 'USB MIDI:USB MIDI MIDI 1 24:0']
	assert.equal(send('USB MIDI MIDI 1'), 'invalid-midi-port')
	assert.equal(send('USB MIDI:USB MIDI MIDI 1 24:0'), 'midi-sent-successfully')
})

test('macOS: names are only matched exactly, and the last of identical names is used', () => {
	start('darwin', { outs: ['IAC Driver Bus 1', 'Pad', 'Pad'] })
	const openPort = mock.method(Output.prototype, 'openPort')
	assert.equal(send('IAC Driver Bus 2'), 'invalid-midi-port')
	assert.equal(send('IAC Driver Bus'), 'invalid-midi-port')
	assert.equal(send('Pad'), 'midi-sent-successfully')
	assert.deepEqual(openPort.mock.calls[0].arguments, [2])
})

test('Windows: triggers follow a renumbered input and work with old names', () => {
	const triggers = [trigger('Pad 0', 'http://new/'), trigger('Pad', 'http://old/'), trigger('Synth 1', 'http://synth/')]
	start('win32', { ins: windows(['Pad', 'Synth']), triggers })
	assert.deepEqual(play('Pad 0'), ['http://new/', 'http://old/'])
	rescan(windows(['Synth', 'New device', 'Pad']))
	assert.deepEqual(play('Pad 2'), ['http://new/', 'http://old/'])
	assert.deepEqual(play('Synth 0'), ['http://synth/'])
	assert.deepEqual(play('New device 1'), [])
	assert.deepEqual(settings.triggers, triggers) // saved names are left alone
})

test('Windows: triggers on duplicate names only fire for the exact input', () => {
	start('win32', {
		ins: windows(['Pad', 'Pad']),
		triggers: [trigger('Pad 1', 'http://1/'), trigger('Pad', 'http://old/')],
	})
	assert.deepEqual(play('Pad 0'), [])
	assert.deepEqual(play('Pad 1'), ['http://1/'])
})

test('Linux: triggers match after the ALSA client number changes', () => {
	const triggers = [trigger('Pad:Pad MIDI 1 20:0', 'http://new/'), trigger('Pad MIDI 1', 'http://old/')]
	start('linux', { ins: ['Pad:Pad MIDI 1 28:0'], triggers })
	assert.deepEqual(play('Pad:Pad MIDI 1 28:0'), ['http://new/', 'http://old/'])
})

test('Windows: adding or updating a trigger opens the input its name refers to', () => {
	for (const save of ['addTrigger', 'updateTrigger']) {
		delete require.cache[midiPath]
		openInputs.clear()
		start('win32', { ins: windows(['Synth', 'Pad']), disabledInputs: ['Pad'] })
		assert.deepEqual(openNames(), ['Synth 0'])
		midi[save](trigger('Pad 0'))
		assert.deepEqual(openNames(), ['Pad 1', 'Synth 0'])
	}
})

test('Windows: a disabled input stays disabled when renumbered, and can be enabled again', () => {
	for (const saved of ['Pad 0', 'Pad']) {
		delete require.cache[midiPath]
		openInputs.clear()
		start('win32', { ins: windows(['Pad', 'Synth']), disabledInputs: [saved] })
		assert.deepEqual(openNames(), ['Synth 1'])
		rescan(windows(['Synth', 'Pad']))
		assert.deepEqual(openNames(), ['Synth 0'])
		assert.equal(midi.isInputDisabled('Pad 1'), true)

		midi.toggleInputDisabled('Pad 1')
		assert.deepEqual(settings.disabledInputs, [])
		assert.deepEqual(openNames(), ['Pad 1', 'Synth 0'])

		midi.toggleInputDisabled('Pad 1')
		assert.deepEqual(settings.disabledInputs, ['Pad 1'])
		assert.deepEqual(openNames(), ['Synth 0'])
	}
})

test('Windows: disabling one of two duplicate names leaves the other on', () => {
	start('win32', { ins: windows(['Pad', 'Pad']), disabledInputs: ['Pad 1'] })
	assert.deepEqual(openNames(), ['Pad 0'])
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
