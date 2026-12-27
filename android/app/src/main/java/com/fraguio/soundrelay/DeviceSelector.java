package com.fraguio.soundrelay;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;

/**
 * Lógica pura de detección y ordenación de dispositivos.
 *
 * La entrada automática busca el Zoom G2 Four (por nombre o por ser USB);
 * la salida automática solo acepta el altavoz interno y nunca el Zoom, para
 * evitar realimentar el instrumento por USB.
 */
public final class DeviceSelector {

    private DeviceSelector() {
    }

    public static String normalize(String value) {
        if (value == null) return "";
        String text = Normalizer.normalize(value, Normalizer.Form.NFD)
                .replaceAll("\\p{M}+", "")
                .toLowerCase(Locale.ROOT)
                .replaceAll("\\s+", " ")
                .trim();
        return text;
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

    public static String menuLabel(AudioDeviceDescriptor device) {
        if (device == null) return "—";
        String name = displayName(device);
        String type = typeLabel(device.type);
        if (name.equalsIgnoreCase(type) || normalize(name).contains(normalize(type))) {
            return name;
        }
        return name + " · " + type;
    }

    /** Entrada automática: Zoom (por nombre) > cualquier USB > ninguna. */
    public static AudioDeviceDescriptor selectAutoInput(List<AudioDeviceDescriptor> inputs) {
        if (inputs == null || inputs.isEmpty()) return null;
        for (AudioDeviceDescriptor device : inputs) {
            if (isZoom(device)) return device;
        }
        for (AudioDeviceDescriptor device : inputs) {
            if (isUsb(device)) return device;
        }
        return null;
    }

    /** Salida automática: solo altavoz interno; nunca una salida USB/externa. */
    public static AudioDeviceDescriptor selectAutoOutput(List<AudioDeviceDescriptor> outputs) {
        if (outputs == null || outputs.isEmpty()) return null;
        for (AudioDeviceDescriptor device : outputs) {
            if (device.type == AudioDeviceDescriptor.TYPE_BUILTIN_SPEAKER) return device;
        }
        for (AudioDeviceDescriptor device : outputs) {
            if (device.type == AudioDeviceDescriptor.TYPE_BUILTIN_SPEAKER_SAFE) return device;
        }
        return null;
    }

    public static List<AudioDeviceDescriptor> sortInputs(List<AudioDeviceDescriptor> inputs) {
        List<AudioDeviceDescriptor> result = new ArrayList<>();
        if (inputs != null) result.addAll(inputs);
        Collections.sort(result, new Comparator<AudioDeviceDescriptor>() {
            @Override
            public int compare(AudioDeviceDescriptor a, AudioDeviceDescriptor b) {
                int pa = isZoom(a) ? 0 : (isUsb(a) ? 1 : 2);
                int pb = isZoom(b) ? 0 : (isUsb(b) ? 1 : 2);
                if (pa != pb) return Integer.compare(pa, pb);
                return displayName(a).compareToIgnoreCase(displayName(b));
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
                return displayName(a).compareToIgnoreCase(displayName(b));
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
