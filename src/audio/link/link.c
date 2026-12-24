/* The VHF link: speech in, through a transmitter, a simulated radio path and a receiver, speech
 * out. Either narrow FM or Escher's digital voice, over the same path. Everything it calls is
 * Escher's own code (vendor/escher). Built with `npm run wasm`. */
#include "escher.h"
#include "radiosim.h"
#include <emscripten.h>
#include <string.h>

#define IN ESCHER_SPEECH_FRAME /* 30 ms at 16 kHz */
#define SIG (ESCHER_SIGNAL_FRAME * 3)

static escher_t *codec;
static radiosim_t *path;
static fmvoice_t *fm_tx;
static fmradio_t *fm_rx;
static radiosim_set_t air = {.cn0_db = 40};
static int carrier, digital;
static double phase;
static unsigned hiss = 1;
static float in[IN], dev[SIG], iq[2 * SIG], out[ESCHER_RX_MAX_OUT(SIG)];

EMSCRIPTEN_KEEPALIVE float *link_in(void) { return in; }
EMSCRIPTEN_KEEPALIVE float *link_out(void) { return out; }

/* A new transmission: both ends forget the last one. */
static void restart(void) {
    if (codec) { escher_tx_reset(codec); escher_rx_reset(codec); }
}

/* Escher's weights, wanted for digital only; the old ones stay in use if these are no good. */
EMSCRIPTEN_KEEPALIVE int link_open(const char *weights) {
    escher_t *next = escher_open(weights);
    if (!next) return 0;
    escher_close(codec);
    codec = next;
    return 1;
}

/* fresh: another station, so nothing carries over. */
EMSCRIPTEN_KEEPALIVE void link_set(int on, int dig, float cn0_db, float detune_hz, int fresh) {
    if (!path) { path = radiosim_open(1); fm_tx = fmvoice_open(2500); fm_rx = fmradio_open(); }
    if (fresh || dig != digital) restart();
    carrier = on; digital = dig; air.cn0_db = cn0_db; air.tuning_hz = detune_hz;
}

/* Takes the 480 samples at link_in, returns how many (16 kHz) are at link_out. */
EMSCRIPTEN_KEEPALIVE int link_run(void) {
    int n = 3 * IN / 2;
    if (digital && !codec) return 0; /* its weights are still on their way */
    /* Escher takes exact silence for the end of a transmission, and a stream that buffers is
     * exactly silent: give it the faint noise of a microphone (about -80 dB). */
    for (int i = 0; i < IN; i++) { hiss = hiss * 1664525u + 1013904223u; in[i] += (float)(int)hiss * (1.6e-4f / 2147483648.0f); }
    if (digital) { n = escher_tx(codec, in, IN, dev); escher_fm(dev, n, &phase, iq); }
    else fmvoice_tx(fm_tx, in, IN, iq);
    if (!carrier) memset(iq, 0, sizeof(float) * 2 * (size_t)n);
    radiosim_run(path, &air, iq, n);
    if (digital) return escher_rx(codec, iq, n, out);
    /* At half level: open FM hiss is far louder than speech, and than the static of the other bands.
     * 24 to 16 kHz; the radio's audio ends at 3 kHz, so straight lines between samples do. */
    fmradio_rx(fm_rx, iq, n, dev);
    for (int i = 0; i < IN / 2; i++) { out[2 * i] = 0.5f * dev[3 * i]; out[2 * i + 1] = 0.25f * (dev[3 * i + 1] + dev[3 * i + 2]); }
    return IN;
}

/* What the receiver believes: the signal in dB-Hz while locked, 0 when not. */
EMSCRIPTEN_KEEPALIVE float link_lock(void) {
    escher_status_t s;
    if (!digital || !codec) return 0;
    escher_rx_status(codec, &s);
    return s.sync ? s.cn0_db : 0;
}
