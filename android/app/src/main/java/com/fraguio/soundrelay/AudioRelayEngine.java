package com.fraguio.soundrelay;

import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.AudioTrack;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;
import android.os.SystemClock;

import java.io.IOException;

/**
 * Motor nativo de captura y reproducción en directo.
 *
 * Captura PCM de la entrada USB seleccionada con AudioRecord y lo reproduce
 * por el altavoz interno seleccionado con AudioTrack. Ambos usan
 * setPreferredDevice() para fijar el dispositivo físico, que es justo lo que
 * un navegador Android no permite hacer. Sin procesado, sin ganancia añadida:
 * los datos PCM pasan tal cual con ganancia unidad.
 */
public final class AudioRelayEngine {

    public interface Listener {
        void onLevel(double db, double peakDb);
        void onRoute(AudioDeviceInfo input, AudioDeviceInfo output);
        void onError(String message);
    }

    public static final class Result {
        public final int sampleRate;
        public final int channels;
        public final int recordBufferBytes;
        public final int trackBufferBytes;

        Result(int sampleRate, int channels, int recordBufferBytes, int trackBufferBytes) {
            this.sampleRate = sampleRate;
            this.channels = channels;
            this.recordBufferBytes = recordBufferBytes;
            this.trackBufferBytes = trackBufferBytes;
        }
    }

    private static final int[] SAMPLE_RATES = {44100, 48000};
    private static final int[] SOURCES = {
            MediaRecorder.AudioSource.UNPROCESSED,
            MediaRecorder.AudioSource.MIC,
    };
    // Bloques pequeños (5,3 ms a 48 kHz) para reducir el búfer mínimo de ida y vuelta.
    private static final int CHUNK_FRAMES = 256;

    private final Listener listener;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private volatile boolean running;
    private volatile AudioRecord record;
    private volatile AudioTrack track;
    private Thread worker;
    private int sampleRate;
    private int channels;

    public AudioRelayEngine(Listener listener) {
        this.listener = listener;
    }

    public boolean isRunning() {
        return running;
    }

    public Result start(AudioDeviceInfo inputDevice, AudioDeviceInfo outputDevice) throws IOException {
        if (running) {
            throw new IOException("Ya hay una escucha en curso.");
        }
        if (inputDevice == null) {
            throw new IOException("No hay ninguna entrada de audio seleccionada.");
        }
        if (outputDevice == null) {
            throw new IOException("No se encontrado el altavoz interno.");
        }

        IOException lastError = null;

        // Se intenta primero la frecuencia nativa de salida del teléfono (en la
        // mayoría de Androids modernos 48 kHz) para evitar el remuestreo del
        // mezclador y optar a la ruta rápida de baja latencia. 44,1 kHz es la
        // frecuencia nativa del G2 Four y queda como alternativa; también se
        // prueba estéreo y mono por si el teléfono no acepta la combinación.
        for (int rate : sampleRatesForDevice()) {
            for (int channelCount = 2; channelCount >= 1; channelCount -= 1) {
                int inMask = channelCount == 2
                        ? AudioFormat.CHANNEL_IN_STEREO
                        : AudioFormat.CHANNEL_IN_MONO;
                int outMask = channelCount == 2
                        ? AudioFormat.CHANNEL_OUT_STEREO
                        : AudioFormat.CHANNEL_OUT_MONO;

                int recordMin = AudioRecord.getMinBufferSize(
                        rate, inMask, AudioFormat.ENCODING_PCM_16BIT);
                int trackMin = AudioTrack.getMinBufferSize(
                        rate, outMask, AudioFormat.ENCODING_PCM_16BIT);
                if (recordMin <= 0 || trackMin <= 0) continue;

                int chunkBytes = CHUNK_FRAMES * channelCount * 2;
                // Sin duplicar los mínimos: cuanto menor es el búfer encolado,
                // menor es el retardo percibido entre la pulsación y el sonido.
                int recordBufferBytes = Math.max(recordMin, chunkBytes * 2);
                int trackBufferBytes = Math.max(trackMin, chunkBytes * 2);

                for (int source : SOURCES) {
                    AudioRecord candidateRecord = null;
                    AudioTrack candidateTrack = null;
                    try {
                        AudioFormat inputFormat = new AudioFormat.Builder()
                                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                                .setSampleRate(rate)
                                .setChannelMask(inMask)
                                .build();

                        candidateRecord = new AudioRecord.Builder()
                                .setAudioSource(source)
                                .setAudioFormat(inputFormat)
                                .setBufferSizeInBytes(recordBufferBytes)
                                .build();

                        if (candidateRecord.getState() != AudioRecord.STATE_INITIALIZED) {
                            throw new IOException("La entrada USB no acepta esta configuración.");
                        }
                        if (!candidateRecord.setPreferredDevice(inputDevice)) {
                            throw new IOException("No se pudo seleccionar la entrada «"
                                    + DeviceSelector.displayName(descriptorOf(inputDevice)) + "».");
                        }

                        AudioFormat outputFormat = new AudioFormat.Builder()
                                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                                .setSampleRate(rate)
                                .setChannelMask(outMask)
                                .build();

                        AudioAttributes.Builder attributesBuilder =
                                new AudioAttributes.Builder()
                                        .setUsage(AudioAttributes.USAGE_MEDIA)
                                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC);
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                            attributesBuilder.setFlags(AudioAttributes.FLAG_LOW_LATENCY);
                        }
                        AudioAttributes attributes = attributesBuilder.build();

                        AudioTrack.Builder trackBuilder = new AudioTrack.Builder()
                                .setAudioAttributes(attributes)
                                .setAudioFormat(outputFormat)
                                .setBufferSizeInBytes(trackBufferBytes)
                                .setTransferMode(AudioTrack.MODE_STREAM);
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                            trackBuilder.setPerformanceMode(
                                    AudioTrack.PERFORMANCE_MODE_LOW_LATENCY);
                        }
                        candidateTrack = trackBuilder.build();

                        if (candidateTrack.getState() != AudioTrack.STATE_INITIALIZED) {
                            throw new IOException("El altavoz interno no acepta esta configuración.");
                        }
                        if (!candidateTrack.setPreferredDevice(outputDevice)) {
                            throw new IOException("No se pudo fijar el altavoz interno como salida.");
                        }

                        candidateRecord.startRecording();
                        if (candidateRecord.getRecordingState()
                                != AudioRecord.RECORDSTATE_RECORDING) {
                            throw new IOException("No se pudo iniciar la captura de audio.");
                        }

                        candidateTrack.play();
                        if (candidateTrack.getPlayState() != AudioTrack.PLAYSTATE_PLAYING) {
                            throw new IOException("No se pudo iniciar la reproducción.");
                        }

                        this.record = candidateRecord;
                        this.track = candidateTrack;
                        this.sampleRate = rate;
                        this.channels = channelCount;
                        this.running = true;

                        final AudioDeviceInfo initialInput = candidateRecord.getRoutedDevice();
                        final AudioDeviceInfo initialOutput = candidateTrack.getRoutedDevice();
                        final AudioRecord activeRecord = candidateRecord;
                        final AudioTrack activeTrack = candidateTrack;
                        worker = new Thread(() -> runLoop(
                                activeRecord, activeTrack, chunkBytes),
                                "soundrelay-audio");
                        worker.start();
                        mainHandler.post(() -> {
                            if (listener != null) listener.onRoute(initialInput, initialOutput);
                        });

                        return new Result(rate, channelCount, recordBufferBytes, trackBufferBytes);
                    } catch (Exception error) {
                        lastError = error instanceof IOException
                                ? (IOException) error
                                : new IOException("No se pudo preparar el audio: " + error.getMessage(),
                                error);
                        releaseQuietly(candidateTrack);
                        releaseQuietly(candidateRecord);
                    }
                }
            }
        }

        throw lastError != null
                ? lastError
                : new IOException("El dispositivo no admite la captura a 44,1/48 kHz.");
    }

    private static int[] sampleRatesForDevice() {
        int nativeRate = 0;
        try {
            nativeRate = AudioTrack.getNativeOutputSampleRate(AudioManager.STREAM_MUSIC);
        } catch (Throwable ignored) {
        }
        if (nativeRate == SAMPLE_RATES[1]) {
            return new int[]{SAMPLE_RATES[1], SAMPLE_RATES[0]};
        }
        return new int[]{SAMPLE_RATES[0], SAMPLE_RATES[1]};
    }

    private void runLoop(AudioRecord activeRecord, AudioTrack activeTrack, int chunkBytes) {
        try {
            Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO);
        } catch (Throwable ignored) {
        }
        int chunkSamples = Math.max(1, chunkBytes / 2);
        short[] buffer = new short[chunkSamples];
        long lastLevelAt = 0L;
        long lastRouteAt = 0L;
        AudioDeviceInfo lastIn = null;
        AudioDeviceInfo lastOut = null;

        try {
            while (running) {
                int read = activeRecord.read(buffer, 0, buffer.length, AudioRecord.READ_BLOCKING);
                if (!running) break;
                if (read < 0) {
                    postError("Se interrumpió la entrada de audio (" + read + ").");
                    return;
                }
                if (read == 0) continue;

                int offset = 0;
                while (offset < read && running) {
                    int written = activeTrack.write(
                            buffer, offset, read - offset, AudioTrack.WRITE_BLOCKING);
                    if (written < 0) {
                        postError("Se interrumpió la salida de audio (" + written + ").");
                        return;
                    }
                    if (written == 0) break;
                    offset += written;
                }
                if (!running) break;

                long now = SystemClock.uptimeMillis();
                if (now - lastLevelAt >= 33L) {
                    lastLevelAt = now;
                    double[] level = computeLevel(buffer, read);
                    mainHandler.post(() -> {
                        if (listener != null) listener.onLevel(level[0], level[1]);
                    });
                }

                if (now - lastRouteAt >= 500L) {
                    lastRouteAt = now;
                    AudioDeviceInfo routedIn = safeRouted(activeRecord);
                    AudioDeviceInfo routedOut = safeRouted(activeTrack);
                    if (!sameDevice(lastIn, routedIn) || !sameDevice(lastOut, routedOut)) {
                        lastIn = routedIn;
                        lastOut = routedOut;
                        final AudioDeviceInfo reportIn = routedIn;
                        final AudioDeviceInfo reportOut = routedOut;
                        mainHandler.post(() -> {
                            if (listener != null) listener.onRoute(reportIn, reportOut);
                        });
                    }
                }
            }
        } catch (Throwable error) {
            if (running) {
                postError("El audio se ha detenido: "
                        + (error.getMessage() == null ? error.getClass().getSimpleName()
                        : error.getMessage()));
            }
        } finally {
            running = false;
            try {
                activeTrack.stop();
            } catch (Throwable ignored) {
            }
            try {
                activeRecord.stop();
            } catch (Throwable ignored) {
            }
            releaseQuietly(activeTrack);
            releaseQuietly(activeRecord);
            if (record == activeRecord) record = null;
            if (track == activeTrack) track = null;
        }
    }

    private static boolean sameDevice(AudioDeviceInfo a, AudioDeviceInfo b) {
        if (a == null && b == null) return true;
        if (a == null || b == null) return false;
        return a.getId() == b.getId();
    }

    private static AudioDeviceInfo safeRouted(AudioRecord record) {
        try {
            return record.getRoutedDevice();
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static AudioDeviceInfo safeRouted(AudioTrack track) {
        try {
            return track.getRoutedDevice();
        } catch (Throwable ignored) {
            return null;
        }
    }

    private void postError(String message) {
        running = false;
        mainHandler.post(() -> {
            if (listener != null) listener.onError(message);
        });
    }

    private static double[] computeLevel(short[] samples, int count) {
        if (count <= 0) return new double[]{-90.0, -90.0};
        double sumSquares = 0.0;
        int peak = 0;
        for (int i = 0; i < count; i += 1) {
            int value = samples[i];
            sumSquares += (double) value * (double) value;
            int absolute = Math.abs(value);
            if (absolute > peak) peak = absolute;
        }
        double rms = Math.sqrt(sumSquares / count) / 32768.0;
        double peakNorm = peak / 32768.0;
        double db = rms > 0.0 ? 20.0 * Math.log10(rms) : -90.0;
        double peakDb = peakNorm > 0.0 ? 20.0 * Math.log10(peakNorm) : -90.0;
        return new double[]{Math.max(-90.0, db), Math.max(-90.0, peakDb)};
    }

    /** Detiene el hilo de audio y libera todos los recursos nativos. */
    public void stop() {
        running = false;
        AudioRecord activeRecord = record;
        AudioTrack activeTrack = track;
        if (activeTrack != null) {
            try {
                if (activeTrack.getPlayState() != AudioTrack.PLAYSTATE_STOPPED) {
                    activeTrack.pause();
                    activeTrack.flush();
                    activeTrack.stop();
                }
            } catch (Throwable ignored) {
            }
        }
        if (activeRecord != null) {
            try {
                if (activeRecord.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) {
                    activeRecord.stop();
                }
            } catch (Throwable ignored) {
            }
        }
        Thread activeWorker = worker;
        worker = null;
        if (activeWorker != null && activeWorker != Thread.currentThread()) {
            try {
                activeWorker.join(1500L);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
            }
        }
    }

    private static void releaseQuietly(AudioTrack activeTrack) {
        if (activeTrack == null) return;
        try {
            activeTrack.stop();
        } catch (Throwable ignored) {
        }
        try {
            activeTrack.release();
        } catch (Throwable ignored) {
        }
    }

    private static void releaseQuietly(AudioRecord activeRecord) {
        if (activeRecord == null) return;
        try {
            activeRecord.stop();
        } catch (Throwable ignored) {
        }
        try {
            activeRecord.release();
        } catch (Throwable ignored) {
        }
    }

    private static AudioDeviceDescriptor descriptorOf(AudioDeviceInfo device) {
        String name = "";
        try {
            CharSequence product = device.getProductName();
            if (product != null) name = product.toString();
        } catch (Throwable ignored) {
        }
        return new AudioDeviceDescriptor(device.getId(), name, device.getType());
    }
}
