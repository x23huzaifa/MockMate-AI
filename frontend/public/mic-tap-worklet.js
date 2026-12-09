/**
 * Microphone tap for the live voice call (AudioWorklet).
 *
 * Runs on the browser's audio thread and passes each block of mic samples
 * (floats at the AudioContext's rate) to the page, which converts them to
 * 16 kHz PCM (client/src/lib/pcm.ts) and sends them to the server.
 * It is a plain static file because the site's security policy only
 * allows scripts from this site itself.
 */
class MicTap extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel && channel.length) this.port.postMessage(channel.slice(0));
    return true;
  }
}

registerProcessor("mic-tap", MicTap);
