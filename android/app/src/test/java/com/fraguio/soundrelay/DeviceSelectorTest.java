package com.fraguio.soundrelay;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.Arrays;
import java.util.List;

public class DeviceSelectorTest {

    private static AudioDeviceDescriptor device(int id, String name, int type) {
        return new AudioDeviceDescriptor(id, name, type);
    }

    @Test
    public void autoInputPrefersZoomByNameOverOtherUsbAndBuiltInMic() {
        List<AudioDeviceDescriptor> inputs = Arrays.asList(
                device(1, "Micrófono interno", AudioDeviceDescriptor.TYPE_BUILTIN_MIC),
                device(2, "USB Audio", AudioDeviceDescriptor.TYPE_USB_DEVICE),
                device(3, "ZOOM G2/G2X FOUR", AudioDeviceDescriptor.TYPE_USB_DEVICE)
        );

        AudioDeviceDescriptor chosen = DeviceSelector.selectAutoInput(inputs);
        assertEquals(3, chosen.id);
        assertTrue(DeviceSelector.isZoom(chosen));
        assertTrue(DeviceSelector.isUsb(chosen));
    }

    @Test
    public void autoInputFallsBackToGenericUsbAndThenToNothing() {
        List<AudioDeviceDescriptor> usbOnly = Arrays.asList(
                device(1, "Micrófono interno", AudioDeviceDescriptor.TYPE_BUILTIN_MIC),
                device(2, "USB Audio", AudioDeviceDescriptor.TYPE_USB_DEVICE)
        );
        assertEquals(2, DeviceSelector.selectAutoInput(usbOnly).id);

        List<AudioDeviceDescriptor> noUsb = Arrays.asList(
                device(1, "Micrófono interno", AudioDeviceDescriptor.TYPE_BUILTIN_MIC)
        );
        assertNull(DeviceSelector.selectAutoInput(noUsb));
        assertNull(DeviceSelector.selectAutoInput(Arrays.<AudioDeviceDescriptor>asList()));
    }

    @Test
    public void autoOutputChoosesOnlyBuiltInSpeakerAndNeverUsbZoom() {
        List<AudioDeviceDescriptor> outputs = Arrays.asList(
                device(10, "Zoom G2 Four", AudioDeviceDescriptor.TYPE_USB_DEVICE),
                device(11, "Altavoz Bluetooth", AudioDeviceDescriptor.TYPE_BLUETOOTH_A2DP),
                device(12, "Altavoz del teléfono", AudioDeviceDescriptor.TYPE_BUILTIN_SPEAKER)
        );

        AudioDeviceDescriptor chosen = DeviceSelector.selectAutoOutput(outputs);
        assertEquals(12, chosen.id);
        assertTrue(DeviceSelector.isBuiltInSpeaker(chosen));

        List<AudioDeviceDescriptor> noSpeaker = Arrays.asList(
                device(10, "Zoom G2 Four", AudioDeviceDescriptor.TYPE_USB_DEVICE),
                device(11, "Altavoz Bluetooth", AudioDeviceDescriptor.TYPE_BLUETOOTH_A2DP)
        );
        assertNull(DeviceSelector.selectAutoOutput(noSpeaker));
    }

    @Test
    public void sortingPlacesZoomAndSpeakerFirst() {
        List<AudioDeviceDescriptor> inputs = DeviceSelector.sortInputs(Arrays.asList(
                device(1, "Micrófono", AudioDeviceDescriptor.TYPE_BUILTIN_MIC),
                device(2, "USB Audio", AudioDeviceDescriptor.TYPE_USB_DEVICE),
                device(3, "Zoom G2 Four", AudioDeviceDescriptor.TYPE_USB_DEVICE)
        ));
        assertEquals(3, inputs.get(0).id);
        assertEquals(2, inputs.get(1).id);
        assertEquals(1, inputs.get(2).id);

        List<AudioDeviceDescriptor> outputs = DeviceSelector.sortOutputs(Arrays.asList(
                device(10, "Zoom G2 Four", AudioDeviceDescriptor.TYPE_USB_DEVICE),
                device(11, "Altavoz del teléfono", AudioDeviceDescriptor.TYPE_BUILTIN_SPEAKER),
                device(12, "Auriculares", AudioDeviceDescriptor.TYPE_WIRED_HEADPHONES)
        ));
        assertEquals(11, outputs.get(0).id);
        assertFalse(DeviceSelector.isUsb(outputs.get(0)));
    }

    @Test
    public void labelsAndFormattingAreReadable() {
        assertEquals("Zoom G2 Four · USB",
                DeviceSelector.menuLabel(device(1, "Zoom G2 Four", AudioDeviceDescriptor.TYPE_USB_DEVICE)));
        assertEquals("Altavoz interno",
                DeviceSelector.displayName(device(2, "", AudioDeviceDescriptor.TYPE_BUILTIN_SPEAKER)));
        assertEquals("Altavoz interno",
                DeviceSelector.menuLabel(device(2, "Altavoz interno", AudioDeviceDescriptor.TYPE_BUILTIN_SPEAKER)));
        assertEquals("44,1 kHz", DeviceSelector.formatSampleRate(44100));
        assertEquals("48 kHz", DeviceSelector.formatSampleRate(48000));
        assertEquals("— dBFS", DeviceSelector.formatDb(-90.0, -90.0));
        assertEquals("< −60 dBFS", DeviceSelector.formatDb(-70.0, -65.0));
        assertEquals("−15,0 dBFS", DeviceSelector.formatDb(-15.0, -12.0));
    }
}
