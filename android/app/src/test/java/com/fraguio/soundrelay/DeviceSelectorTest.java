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
    public void filterInputsKeepsOnlyMicrophoneAndUsbWithoutDuplicates() {
        List<AudioDeviceDescriptor> raw = Arrays.asList(
                device(1, "Micrófono interno", AudioDeviceDescriptor.TYPE_BUILTIN_MIC),
                device(2, "Micrófono 2", AudioDeviceDescriptor.TYPE_BUILTIN_MIC),
                device(3, "Telefonía", AudioDeviceDescriptor.TYPE_TELEPHONY),
                device(4, "Audio", 99),
                device(5, "Zoom G2 Four", AudioDeviceDescriptor.TYPE_USB_DEVICE),
                device(6, "Zoom G2 Four", AudioDeviceDescriptor.TYPE_USB_DEVICE),
                device(7, "USB Audio", AudioDeviceDescriptor.TYPE_USB_HEADSET),
                device(8, "USB Audio", AudioDeviceDescriptor.TYPE_USB_DEVICE),
                device(9, "Auriculares", AudioDeviceDescriptor.TYPE_WIRED_HEADSET)
        );

        List<AudioDeviceDescriptor> filtered = DeviceSelector.filterInputs(raw);
        assertEquals(3, filtered.size());
        assertEquals(1, filtered.get(0).id);
        assertEquals(5, filtered.get(1).id);
        assertEquals(7, filtered.get(2).id);
    }

    @Test
    public void inputLabelsUseDetectedDeviceNameOrGenericUsb() {
        assertEquals("Micrófono",
                DeviceSelector.inputMenuLabel(device(1, "Micrófono interno",
                        AudioDeviceDescriptor.TYPE_BUILTIN_MIC)));
        assertEquals("Zoom G2 Four",
                DeviceSelector.inputMenuLabel(device(2, "Zoom G2 Four",
                        AudioDeviceDescriptor.TYPE_USB_DEVICE)));
        assertEquals("USB",
                DeviceSelector.inputMenuLabel(device(3, "USB Audio",
                        AudioDeviceDescriptor.TYPE_USB_DEVICE)));
        assertEquals("USB",
                DeviceSelector.inputMenuLabel(device(4, "",
                        AudioDeviceDescriptor.TYPE_USB_HEADSET)));
        assertFalse(DeviceSelector.inputMenuLabel(device(5, "USB Audio",
                AudioDeviceDescriptor.TYPE_USB_DEVICE)).toLowerCase().contains("zoom"));
    }

    @Test
    public void filterOutputsRemovesTelephonyAndDuplicates() {
        List<AudioDeviceDescriptor> raw = Arrays.asList(
                device(10, "Altavoz del teléfono", AudioDeviceDescriptor.TYPE_BUILTIN_SPEAKER),
                device(11, "Altavoz del teléfono", AudioDeviceDescriptor.TYPE_BUILTIN_SPEAKER_SAFE),
                device(12, "Telefonía", AudioDeviceDescriptor.TYPE_TELEPHONY),
                device(13, "Bluetooth", AudioDeviceDescriptor.TYPE_BLUETOOTH_A2DP),
                device(14, "Bluetooth", AudioDeviceDescriptor.TYPE_BLUETOOTH_A2DP),
                device(15, "Zoom G2 Four", AudioDeviceDescriptor.TYPE_USB_DEVICE)
        );

        List<AudioDeviceDescriptor> filtered = DeviceSelector.filterOutputs(raw);
        assertEquals(3, filtered.size());
        assertEquals(10, filtered.get(0).id);
        assertEquals(13, filtered.get(1).id);
        assertEquals(15, filtered.get(2).id);
        for (AudioDeviceDescriptor output : filtered) {
            assertFalse(DeviceSelector.isTelephony(output));
        }
    }

    @Test
    public void defaultInputPrefersZoomThenUsbThenMicrophone() {
        List<AudioDeviceDescriptor> withZoom = Arrays.asList(
                device(1, "Micrófono", AudioDeviceDescriptor.TYPE_BUILTIN_MIC),
                device(2, "USB Audio", AudioDeviceDescriptor.TYPE_USB_DEVICE),
                device(3, "Zoom G2 Four", AudioDeviceDescriptor.TYPE_USB_DEVICE)
        );
        assertEquals(3, DeviceSelector.selectDefaultInput(withZoom).id);

        List<AudioDeviceDescriptor> usbOnly = Arrays.asList(
                device(1, "Micrófono", AudioDeviceDescriptor.TYPE_BUILTIN_MIC),
                device(2, "USB Audio", AudioDeviceDescriptor.TYPE_USB_DEVICE)
        );
        assertEquals(2, DeviceSelector.selectDefaultInput(usbOnly).id);

        List<AudioDeviceDescriptor> micOnly = Arrays.asList(
                device(1, "Micrófono", AudioDeviceDescriptor.TYPE_BUILTIN_MIC)
        );
        assertEquals(1, DeviceSelector.selectDefaultInput(micOnly).id);
        assertNull(DeviceSelector.selectDefaultInput(null));
    }

    @Test
    public void defaultOutputIsBuiltInSpeakerWhenPresent() {
        List<AudioDeviceDescriptor> outputs = Arrays.asList(
                device(10, "Zoom G2 Four", AudioDeviceDescriptor.TYPE_USB_DEVICE),
                device(11, "Bluetooth", AudioDeviceDescriptor.TYPE_BLUETOOTH_A2DP),
                device(12, "Altavoz del teléfono", AudioDeviceDescriptor.TYPE_BUILTIN_SPEAKER)
        );
        AudioDeviceDescriptor chosen = DeviceSelector.selectDefaultOutput(outputs);
        assertEquals(12, chosen.id);
        assertTrue(DeviceSelector.isBuiltInSpeaker(chosen));
        assertFalse(DeviceSelector.isUsb(chosen));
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
        assertTrue(DeviceSelector.isBuiltInSpeaker(outputs.get(0)));
    }

    @Test
    public void formattingIsReadable() {
        assertEquals("44,1 kHz", DeviceSelector.formatSampleRate(44100));
        assertEquals("48 kHz", DeviceSelector.formatSampleRate(48000));
        assertEquals("— dBFS", DeviceSelector.formatDb(-90.0, -90.0));
        assertEquals("< −60 dBFS", DeviceSelector.formatDb(-70.0, -65.0));
        assertEquals("−15,0 dBFS", DeviceSelector.formatDb(-15.0, -12.0));
    }
}
