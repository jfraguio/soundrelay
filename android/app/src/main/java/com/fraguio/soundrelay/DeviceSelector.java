package com.fraguio.soundrelay;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Lógica pura de detección, filtrado y ordenación de dispositivos.
 *
 * Entradas visibles: solo micrófono y dispositivos USB.
 * Salidas visibles: sin Telefonía y sin duplicados.
 * La salida preferida es siempre el altavoz interno; nunca se elige el USB.
 */
public final class DeviceSelector {

    private DeviceSelector() {
    }

    private static final Set<String> GENERIC_NAMES = new HashSet<>(Arrays.asList(
            "unknown", "audio", "audio device", "usb", "usb audio", "usb audio device",
            "usb device", "usb-audio", "device", "default"
    ));

    public static String normalize(String value) {
        if (value == null) return "";
        return Normalizer.normalize(value, Normalizer.Form.NFD)
                .replaceAll("\\p{M}+", "")
                .toLowerCase(Locale.ROOT)
                .replaceAll("\\s+", " ")
                .trim();
    }

    public static boolean isUsb(AudioDeviceDescriptor device) {
        if (device == null) return false;
        return device.type == AudioDeviceDescriptor.TYPE_USB_DEVICE
                || device.type == AudioDeviceDescriptor.TYPE_USB_ACCESSORY
                || device.type == AudioDeviceDescriptor.TYPE_USB_HEADSET;
    }

    public static boolean isZoom(AudioDeviceDescriptor device) {
        if (device == null) return false;
        String text = normalize(device.name);
        if (text.isEmpty()) return false;
        return text.contains("zoom")
                || text.contains("g2 four")
                || text.contains("g2four")
                || text.contains("g2x four")
                || text.contains("g2xfour")
                || text.contains("g2/g2x");
    }

    public static boolean isBuiltInSpeaker(AudioDeviceDescriptor device) {
        if (device == null) return false;
        return device.type == AudioDeviceDescriptor.TYPE_BUILTIN_SPEAKER
                || device.type == AudioDeviceDescriptor.TYPE_BUILTIN_SPEAKER_SAFE;
    }

    public static boolean isBuiltInMic(AudioDeviceDescriptor device) {
        return device != null && device.type == AudioDeviceDescriptor.TYPE_BUILTIN_MIC;
    }

    public static boolean isTelephony(AudioDeviceDescriptor device) {
        return device != null && device.type == AudioDeviceDescriptor.TYPE_TELEPHONY;
    }

    private static boolean hasMeaningfulName(AudioDeviceDescriptor device) {
        if (device == null) return false;
        String normalized = normalize(device.name);
        return !normalized.isEmpty() && !GENERIC_NAMES.contains(normalized);
    }

    public static String typeLabel(int type) {
        switch (type) {
            case AudioDeviceDescriptor.TYPE_BUILTIN_EARPIECE:
                return "Auricular interno";
            case AudioDeviceDescriptor.TYPE_BUILTIN_SPEAKER:
            case AudioDeviceDescriptor.TYPE_BUILTIN_SPEAKER_SAFE:
                return "Altavoz interno";
            case AudioDeviceDescriptor.TYPE_WIRED_HEADSET:
                return "Auriculares con micro";
            case AudioDeviceDescriptor.TYPE_WIRED_HEADPHONES:
                return "Auriculares";
            case AudioDeviceDescriptor.TYPE_LINE_ANALOG:
            case AudioDeviceDescriptor.TYPE_AUX_LINE:
                return "Línea analógica";
            case AudioDeviceDescriptor.TYPE_LINE_DIGITAL:
                return "Línea digital";
            case AudioDeviceDescriptor.TYPE_BLUETOOTH_SCO:
            case AudioDeviceDescriptor.TYPE_BLUETOOTH_A2DP:
                return "Bluetooth";
            case AudioDeviceDescriptor.TYPE_HDMI:
                return "HDMI";
            case AudioDeviceDescriptor.TYPE_USB_DEVICE:
            case AudioDeviceDescriptor.TYPE_USB_ACCESSORY:
            case AudioDeviceDescriptor.TYPE_USB_HEADSET:
                return "USB";
            case AudioDeviceDescriptor.TYPE_BUILTIN_MIC:
                return "Micrófono";
            case AudioDeviceDescriptor.TYPE_TELEPHONY:
                return "Telefonía";
            case AudioDeviceDescriptor.TYPE_DOCK:
                return "Base";
            default:
                return "Audio";
        }
    }

    public static String displayName(AudioDeviceDescriptor device) {
        if (device == null) return "—";
        String name = device.name == null ? "" : device.name.trim();
        if (name.isEmpty() || name.equalsIgnoreCase("unknown")) {
            return typeLabel(device.type);
        }
        return name;
    }

    /** Etiqueta de la entrada: Micrófono, o nombre del USB si lo tiene; si no, USB. */
    public static String inputMenuLabel(AudioDeviceDescriptor device) {
        if (device == null) return "—";
        if (isBuiltInMic(device)) return "Micrófono";
        if (isUsb(device)) {
            return hasMeaningfulName(device) ? device.name.trim() : "USB";
        }
        return menuLabel(device);
    }

    /** Etiqueta de la salida, sin repetir el tipo cuando ya es suficientemente claro. */
    public static String outputMenuLabel(AudioDeviceDescriptor device) {
        if (device == null) return "—";
        if (isBuiltInSpeaker(device)) {
            return hasMeaningfulName(device) ? device.name.trim() : "Altavoz interno";
        }
        if (isUsb(device)) {
            if (!hasMeaningfulName(device)) return "USB";
            return normalize(device.name).contains("usb")
                    ? device.name.trim()
                    : device.name.trim() + " · USB";
        }
        return menuLabel(device);
    }

    public static String menuLabel(AudioDeviceDescriptor device) {
        if (device == null) return "—";
        String name = displayName(device);
        String type = typeLabel(device.type);
        if (name.equalsIgnoreCase(type) || normalize(name).contains(normalize(type))) {
            return name;
        }
        return name + " · " + type;
    }

    /** Deja solo micrófono y USB, sin entradas repetidas. */
    public static List<AudioDeviceDescriptor> filterInputs(List<AudioDeviceDescriptor> inputs) {
        List<AudioDeviceDescriptor> result = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        if (inputs == null) return result;
        for (AudioDeviceDescriptor device : inputs) {
            if (device == null) continue;
            if (!isUsb(device) && !isBuiltInMic(device)) continue;
            String key = normalize(inputMenuLabel(device));
            if (seen.add(key)) result.add(device);
        }
        return result;
    }

    /** Quita Telefonía y salidas repetidas. */
    public static List<AudioDeviceDescriptor> filterOutputs(List<AudioDeviceDescriptor> outputs) {
        List<AudioDeviceDescriptor> result = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        if (outputs == null) return result;
        for (AudioDeviceDescriptor device : outputs) {
            if (device == null || isTelephony(device)) continue;
            String key = normalize(outputMenuLabel(device));
            if (seen.add(key)) result.add(device);
        }
        return result;
    }

    /** Entrada preferida por defecto: Zoom si consta su nombre > USB > micrófono. */
    public static AudioDeviceDescriptor selectDefaultInput(List<AudioDeviceDescriptor> inputs) {
        if (inputs == null || inputs.isEmpty()) return null;
        for (AudioDeviceDescriptor device : inputs) {
            if (isZoom(device)) return device;
        }
        for (AudioDeviceDescriptor device : inputs) {
            if (isUsb(device)) return device;
        }
        for (AudioDeviceDescriptor device : inputs) {
            if (isBuiltInMic(device)) return device;
        }
        return inputs.get(0);
    }

    /** Salida preferida por defecto: altavoz interno. */
    public static AudioDeviceDescriptor selectDefaultOutput(List<AudioDeviceDescriptor> outputs) {
        if (outputs == null || outputs.isEmpty()) return null;
        for (AudioDeviceDescriptor device : outputs) {
            if (device.type == AudioDeviceDescriptor.TYPE_BUILTIN_SPEAKER) return device;
        }
        for (AudioDeviceDescriptor device : outputs) {
            if (device.type == AudioDeviceDescriptor.TYPE_BUILTIN_SPEAKER_SAFE) return device;
        }
        return outputs.get(0);
    }

    public static List<AudioDeviceDescriptor> sortInputs(List<AudioDeviceDescriptor> inputs) {
        List<AudioDeviceDescriptor> result = new ArrayList<>();
        if (inputs != null) result.addAll(inputs);
        Collections.sort(result, new Comparator<AudioDeviceDescriptor>() {
            @Override
            public int compare(AudioDeviceDescriptor a, AudioDeviceDescriptor b) {
                int pa = isZoom(a) ? 0 : (isUsb(a) ? 1 : (isBuiltInMic(a) ? 2 : 3));
                int pb = isZoom(b) ? 0 : (isUsb(b) ? 1 : (isBuiltInMic(b) ? 2 : 3));
                if (pa != pb) return Integer.compare(pa, pb);
                return inputMenuLabel(a).compareToIgnoreCase(inputMenuLabel(b));
            }
        });
        return result;
    }

    public static List<AudioDeviceDescriptor> sortOutputs(List<AudioDeviceDescriptor> outputs) {
        List<AudioDeviceDescriptor> result = new ArrayList<>();
        if (outputs != null) result.addAll(outputs);
        Collections.sort(result, new Comparator<AudioDeviceDescriptor>() {
            @Override
            public int compare(AudioDeviceDescriptor a, AudioDeviceDescriptor b) {
                int pa = isBuiltInSpeaker(a) ? 0 : (isUsb(a) ? 2 : 1);
                int pb = isBuiltInSpeaker(b) ? 0 : (isUsb(b) ? 2 : 1);
                if (pa != pb) return Integer.compare(pa, pb);
                return outputMenuLabel(a).compareToIgnoreCase(outputMenuLabel(b));
            }
        });
        return result;
    }

    public static AudioDeviceDescriptor findById(List<AudioDeviceDescriptor> devices, int id) {
        if (devices == null) return null;
        for (AudioDeviceDescriptor device : devices) {
            if (device.id == id) return device;
        }
        return null;
    }

    public static String formatDb(double db, double peakDb) {
        if (!Double.isFinite(db) || db <= -90.0) return "— dBFS";
        if (db < -60.0) return "< −60 dBFS";
        String formatted = String.format(Locale.US, "%.1f", db).replace('.', ',').replace("-", "−");
        return formatted + " dBFS";
    }

    public static String formatSampleRate(int sampleRate) {
        if (sampleRate <= 0) return "";
        double khz = sampleRate / 1000.0;
        if (Math.abs(khz - Math.rint(khz)) < 0.001) {
            return String.format(Locale.US, "%d kHz", Math.round(khz));
        }
        return String.format(Locale.US, "%.1f", khz).replace('.', ',') + " kHz";
    }
}
