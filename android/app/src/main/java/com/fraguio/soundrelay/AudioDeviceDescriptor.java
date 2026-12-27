package com.fraguio.soundrelay;

/**
 * Descripción inmutable y sin dependencias de Android de un dispositivo de audio.
 * Los valores de tipo coinciden con AudioDeviceInfo para poder convertir sin coste.
 */
public final class AudioDeviceDescriptor {
    public static final int TYPE_BUILTIN_EARPIECE = 1;
    public static final int TYPE_BUILTIN_SPEAKER = 2;
    public static final int TYPE_WIRED_HEADSET = 3;
    public static final int TYPE_WIRED_HEADPHONES = 4;
    public static final int TYPE_LINE_ANALOG = 5;
    public static final int TYPE_LINE_DIGITAL = 6;
    public static final int TYPE_BLUETOOTH_SCO = 7;
    public static final int TYPE_BLUETOOTH_A2DP = 8;
    public static final int TYPE_HDMI = 9;
    public static final int TYPE_USB_DEVICE = 11;
    public static final int TYPE_USB_ACCESSORY = 12;
    public static final int TYPE_DOCK = 13;
    public static final int TYPE_BUILTIN_MIC = 15;
    public static final int TYPE_TELEPHONY = 18;
    public static final int TYPE_AUX_LINE = 19;
    public static final int TYPE_USB_HEADSET = 22;
    public static final int TYPE_BUILTIN_SPEAKER_SAFE = 24;

    public final int id;
    public final String name;
    public final int type;

    public AudioDeviceDescriptor(int id, String name, int type) {
        this.id = id;
        this.name = name == null ? "" : name.trim();
        this.type = type;
    }
}
