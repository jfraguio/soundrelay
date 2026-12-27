package com.fraguio.soundrelay;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioAttributes;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.View;
import android.view.WindowManager;
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.Spinner;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;

/**
 * Pantalla única de SoundRelay.
 *
 * Captura la entrada USB (Zoom G2 Four) y la reproduce por el altavoz interno
 * usando AudioRecord/AudioTrack con setPreferredDevice, sin depender de un
 * navegador. No guarda ni envía audio.
 */
public final class MainActivity extends Activity implements AudioRelayEngine.Listener {
    private static final int REQUEST_RECORD_AUDIO = 1001;

    private static final String TONE_IDLE = "idle";
    private static final String TONE_OK = "ok";
    private static final String TONE_LIVE = "live";
    private static final String TONE_WARN = "warn";
    private static final String TONE_BAD = "bad";

    private AudioManager audioManager;
    private AudioRelayEngine engine;
    private final ExecutorService audioExecutor = Executors.newSingleThreadExecutor();

    private Spinner inputSpinner;
    private Spinner outputSpinner;
    private Button primaryButton;
    private TextView primaryCaption;
    private TextView statusTitle;
    private TextView statusDetail;
    private View statusLed;
    private TextView bannerView;
    private TextView levelDb;
    private TextView routeText;
    private LevelMeterView levelMeter;

    private final List<AudioDeviceDescriptor> inputDescriptors = new ArrayList<>();
    private final List<AudioDeviceDescriptor> outputDescriptors = new ArrayList<>();
    private final Map<Integer, AudioDeviceInfo> inputDevicesById = new HashMap<>();
    private final Map<Integer, AudioDeviceInfo> outputDevicesById = new HashMap<>();
    private final List<DeviceOption> inputOptions = new ArrayList<>();
    private final List<DeviceOption> outputOptions = new ArrayList<>();

    private int selectedInputId = -1; // -1 = automático
    private int selectedOutputId = -1; // -1 = automático
    private int activeInputId = -1;

    private boolean listening = false;
    private boolean starting = false;
    private boolean stopping = false;
    private boolean permissionDenied = false;
    private boolean pendingStartAfterPermission = false;
    private boolean restoringSpinners = false;

    private String chip = "Sin detectar";
    private String detail = "Conecta el Zoom por USB-C.";
    private String tone = TONE_IDLE;
    private String banner = "";
    private boolean bannerOpensSettings = false;
    private int activeSampleRate = 0;
    private int activeChannels = 0;
    private double meterPeakDb = -90.0;

    private AudioDeviceInfo routedInput;
    private AudioDeviceInfo routedOutput;

    private AudioFocusRequest focusRequest;
    private final AudioManager.OnAudioFocusChangeListener focusListener = focusChange -> {
        if (focusChange == AudioManager.AUDIOFOCUS_LOSS
                || focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT
                || focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK) {
            if (listening || starting) {
                stopListening("focus");
                setBanner("El audio se detuvo porque otra aplicación ha tomado el sonido.");
                chip = "En pausa";
                detail = "Pulsa PLAY para volver a escuchar.";
                tone = TONE_WARN;
                render();
            }
        }
    };

    private final AudioDeviceCallback deviceCallback = new AudioDeviceCallback() {
        @Override
        public void onAudioDevicesAdded(AudioDeviceInfo[] addedDevices) {
            runOnUiThread(() -> refreshDevices());
        }

        @Override
        public void onAudioDevicesRemoved(AudioDeviceInfo[] removedDevices) {
            runOnUiThread(() -> {
                boolean activeInputRemoved = false;
                if (listening && activeInputId != -1) {
                    for (AudioDeviceInfo device : removedDevices) {
                        if (device.getId() == activeInputId) {
                            activeInputRemoved = true;
                            break;
                        }
                    }
                }
                if (activeInputRemoved) {
                    stopListening("disconnect");
                    setBanner("Entrada desconectada. Vuelve a conectar el Zoom por USB-C y pulsa PLAY.");
                    chip = "Sin entrada";
                    detail = "La entrada de audio se ha desconectado.";
                    tone = TONE_BAD;
                }
                refreshDevices();
            });
        }
    };

    private static final class DeviceOption {
        final AudioDeviceDescriptor device;
        final String label;

        DeviceOption(AudioDeviceDescriptor device, String label) {
            this.device = device;
            this.label = label;
        }

        @Override
        public String toString() {
            return label;
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        audioManager = (AudioManager) getSystemService(AUDIO_SERVICE);
        engine = new AudioRelayEngine(this);

        inputSpinner = findViewById(R.id.inputSpinner);
        outputSpinner = findViewById(R.id.outputSpinner);
        primaryButton = findViewById(R.id.primaryButton);
        primaryCaption = findViewById(R.id.primaryCaption);
        statusTitle = findViewById(R.id.statusTitle);
        statusDetail = findViewById(R.id.statusDetail);
        statusLed = findViewById(R.id.statusLed);
        bannerView = findViewById(R.id.banner);
        levelDb = findViewById(R.id.levelDb);
        routeText = findViewById(R.id.routeText);
        levelMeter = findViewById(R.id.levelMeter);

        inputSpinner.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            @Override
            public void onItemSelected(AdapterView<?> parent, View view, int position, long id) {
                if (restoringSpinners) return;
                if (position < 0 || position >= inputOptions.size()) return;
                DeviceOption option = inputOptions.get(position);
                selectedInputId = option.device == null ? -1 : option.device.id;
                if (!listening && !starting && !stopping) {
                    clearTransientBanner();
                    updateIdleStatus();
                    render();
                }
            }

            @Override
            public void onNothingSelected(AdapterView<?> parent) {
            }
        });

        outputSpinner.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            @Override
            public void onItemSelected(AdapterView<?> parent, View view, int position, long id) {
                if (restoringSpinners) return;
                if (position < 0 || position >= outputOptions.size()) return;
                DeviceOption option = outputOptions.get(position);
                selectedOutputId = option.device == null ? -1 : option.device.id;
            }

            @Override
            public void onNothingSelected(AdapterView<?> parent) {
            }
        });

        primaryButton.setOnClickListener(view -> onPrimaryClick());

        if (audioManager != null) {
            audioManager.registerAudioDeviceCallback(deviceCallback, null);
        }
        refreshDevices();
    }

    private void onPrimaryClick() {
        if (starting || stopping) return;
        if (listening) {
            stopListening("user");
            return;
        }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED) {
            pendingStartAfterPermission = true;
            permissionDenied = false;
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQUEST_RECORD_AUDIO);
            return;
        }
        permissionDenied = false;
        startListening();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions,
                                           int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != REQUEST_RECORD_AUDIO) return;
        boolean granted = grantResults.length > 0
                && grantResults[0] == PackageManager.PERMISSION_GRANTED;
        boolean shouldStart = pendingStartAfterPermission;
        pendingStartAfterPermission = false;
        if (granted) {
            permissionDenied = false;
            clearBanner();
            updateIdleStatus();
            render();
            if (shouldStart) startListening();
        } else {
            permissionDenied = true;
            chip = "Sin acceso";
            detail = "Permiso de micrófono denegado.";
            tone = TONE_BAD;
            setBanner("Activa el micrófono para SoundRelay en los ajustes de Android.", true);
            render();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (permissionDenied && checkSelfPermission(Manifest.permission.RECORD_AUDIO)
                == PackageManager.PERMISSION_GRANTED) {
            permissionDenied = false;
            clearBanner();
            updateIdleStatus();
            render();
        }
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (listening || starting) {
            stopListening("background");
        }
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        if (audioManager != null) {
            try {
                audioManager.unregisterAudioDeviceCallback(deviceCallback);
            } catch (Throwable ignored) {
            }
        }
        if (listening || starting) {
            stopListening("destroy");
        }
        abandonAudioFocus();
        audioExecutorExecute(() -> engine.stop());
        audioExecutor.shutdown();
    }

    private void audioExecutorExecute(Runnable task) {
        if (audioExecutor.isShutdown()) return;
        try {
            audioExecutor.execute(task);
        } catch (RejectedExecutionException ignored) {
        }
    }

    private AudioDeviceDescriptor descriptorOf(AudioDeviceInfo device) {
        String name = "";
        try {
            CharSequence product = device.getProductName();
            if (product != null) name = product.toString();
        } catch (Throwable ignored) {
        }
        return new AudioDeviceDescriptor(device.getId(), name, device.getType());
    }

    private void refreshDevices() {
        if (audioManager == null) return;
        List<AudioDeviceDescriptor> rawInputs = new ArrayList<>();
        List<AudioDeviceDescriptor> rawOutputs = new ArrayList<>();
        Map<Integer, AudioDeviceInfo> newInputsById = new HashMap<>();
        Map<Integer, AudioDeviceInfo> newOutputsById = new HashMap<>();

        try {
            for (AudioDeviceInfo device : audioManager.getDevices(AudioManager.GET_DEVICES_INPUTS)) {
                rawInputs.add(descriptorOf(device));
                newInputsById.put(device.getId(), device);
            }
        } catch (Throwable ignored) {
        }
        try {
            for (AudioDeviceInfo device : audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
                rawOutputs.add(descriptorOf(device));
                newOutputsById.put(device.getId(), device);
            }
        } catch (Throwable ignored) {
        }

        inputDescriptors.clear();
        inputDescriptors.addAll(DeviceSelector.sortInputs(rawInputs));
        outputDescriptors.clear();
        outputDescriptors.addAll(DeviceSelector.sortOutputs(rawOutputs));
        inputDevicesById.clear();
        inputDevicesById.putAll(newInputsById);
        outputDevicesById.clear();
        outputDevicesById.putAll(newOutputsById);

        if (selectedInputId != -1
                && DeviceSelector.findById(inputDescriptors, selectedInputId) == null) {
            selectedInputId = -1;
        }
        if (selectedOutputId != -1
                && DeviceSelector.findById(outputDescriptors, selectedOutputId) == null) {
            selectedOutputId = -1;
        }

        rebuildSpinners();
        if (!listening && !starting && !stopping) {
            updateIdleStatus();
        }
        render();
    }

    private void rebuildSpinners() {
        restoringSpinners = true;
        inputOptions.clear();
        DeviceOption inputAuto = inputAutoOption();
        inputOptions.add(inputAuto);
        for (AudioDeviceDescriptor device : inputDescriptors) {
            inputOptions.add(new DeviceOption(device, DeviceSelector.menuLabel(device)));
        }
        ArrayAdapter<DeviceOption> inputAdapter = new ArrayAdapter<>(
                this, R.layout.item_spinner_selected, inputOptions);
        inputAdapter.setDropDownViewResource(R.layout.item_spinner_dropdown);
        inputSpinner.setAdapter(inputAdapter);
        inputSpinner.setSelection(findOptionPosition(inputOptions, selectedInputId), false);

        outputOptions.clear();
        outputOptions.add(outputAutoOption());
        for (AudioDeviceDescriptor device : outputDescriptors) {
            outputOptions.add(new DeviceOption(device, DeviceSelector.menuLabel(device)));
        }
        ArrayAdapter<DeviceOption> outputAdapter = new ArrayAdapter<>(
                this, R.layout.item_spinner_selected, outputOptions);
        outputAdapter.setDropDownViewResource(R.layout.item_spinner_dropdown);
        outputSpinner.setAdapter(outputAdapter);
        outputSpinner.setSelection(findOptionPosition(outputOptions, selectedOutputId), false);
        inputSpinner.post(() -> restoringSpinners = false);
    }

    private DeviceOption inputAutoOption() {
        AudioDeviceDescriptor auto = DeviceSelector.selectAutoInput(inputDescriptors);
        String label = auto == null
                ? "Automático · Zoom USB"
                : "Automático · " + DeviceSelector.menuLabel(auto);
        return new DeviceOption(null, label);
    }

    private DeviceOption outputAutoOption() {
        AudioDeviceDescriptor auto = DeviceSelector.selectAutoOutput(outputDescriptors);
        String label = auto == null
                ? "Automático · altavoz interno"
                : "Automático · " + DeviceSelector.menuLabel(auto);
        return new DeviceOption(null, label);
    }

    private static int findOptionPosition(List<DeviceOption> options, int selectedId) {
        if (selectedId == -1) return 0;
        for (int i = 1; i < options.size(); i += 1) {
            DeviceOption option = options.get(i);
            if (option.device != null && option.device.id == selectedId) return i;
        }
        return 0;
    }

    private AudioDeviceDescriptor resolvedInput() {
        if (selectedInputId != -1) {
            return DeviceSelector.findById(inputDescriptors, selectedInputId);
        }
        return DeviceSelector.selectAutoInput(inputDescriptors);
    }

    private AudioDeviceDescriptor resolvedOutput() {
        if (selectedOutputId != -1) {
            return DeviceSelector.findById(outputDescriptors, selectedOutputId);
        }
        return DeviceSelector.selectAutoOutput(outputDescriptors);
    }

    private void updateIdleStatus() {
        if (listening || starting || stopping) return;
        if (permissionDenied) {
            chip = "Sin acceso";
            detail = "Activa el micrófono en los ajustes de Android.";
            tone = TONE_BAD;
            return;
        }
        AudioDeviceDescriptor input = resolvedInput();
        if (input == null) {
            if (inputDescriptors.isEmpty()) {
                chip = "Sin entradas";
                detail = "Conecta el Zoom por USB-C.";
            } else {
                chip = "No detectado";
                detail = "Conecta el Zoom por USB-C.";
            }
            tone = TONE_BAD;
            return;
        }
        if (DeviceSelector.isZoom(input)) {
            chip = "Detectado";
            detail = "Listo para escuchar.";
            tone = TONE_OK;
        } else if (DeviceSelector.isUsb(input)) {
            chip = "Detectado";
            detail = "Entrada USB: " + DeviceSelector.displayName(input);
            tone = TONE_OK;
        } else {
            chip = "Otra entrada";
            detail = "Entrada seleccionada: " + DeviceSelector.displayName(input);
            tone = TONE_WARN;
        }
    }

    private void startListening() {
        if (listening || starting || stopping) return;
        clearBanner();
        routeWarningText = "";
        refreshDevices();
        if (permissionDenied) return;

        AudioDeviceDescriptor inputDesc = resolvedInput();
        if (inputDesc == null) {
            chip = "No detectado";
            detail = "Conecta el Zoom por USB-C.";
            tone = TONE_BAD;
            setBanner("No se detecta ninguna entrada USB. Conecta el Zoom G2 Four por USB-C.");
            render();
            return;
        }
        AudioDeviceDescriptor outputDesc = resolvedOutput();
        if (outputDesc == null) {
            chip = "Sin altavoz";
            detail = "No se encontró el altavoz interno del teléfono.";
            tone = TONE_BAD;
            setBanner("No se encontró el altavoz interno del teléfono. Elige una salida manualmente.");
            render();
            return;
        }
        AudioDeviceInfo inputDevice = inputDevicesById.get(inputDesc.id);
        AudioDeviceInfo outputDevice = outputDevicesById.get(outputDesc.id);
        if (inputDevice == null || outputDevice == null) {
            chip = "No disponible";
            detail = "El dispositivo seleccionado ya no está conectado.";
            tone = TONE_BAD;
            setBanner("El dispositivo seleccionado ya no está disponible. Vuelve a intentarlo.");
            render();
            return;
        }

        if (!requestAudioFocus()) {
            chip = "Audio ocupado";
            detail = "Otra aplicación está usando el audio.";
            tone = TONE_WARN;
            setBanner("No se pudo obtener el foco de audio. Cierra otras apps que estén sonando.");
            render();
            return;
        }

        starting = true;
        stopping = false;
        meterPeakDb = -90.0;
        levelMeter.reset();
        levelDb.setText("— dBFS");
        chip = "Iniciando";
        detail = "Abriendo audio…";
        tone = TONE_WARN;
        render();

        final int sessionInputId = inputDesc.id;
        final AudioDeviceInfo chosenInput = inputDevice;
        final AudioDeviceInfo chosenOutput = outputDevice;

        audioExecutorExecute(() -> {
            try {
                AudioRelayEngine.Result result = engine.start(chosenInput, chosenOutput);
                runOnUiThread(() -> {
                    if (isFinishing() || isDestroyed()) return;
                    if (!starting) {
                        audioExecutorExecute(() -> engine.stop());
                        return;
                    }
                    starting = false;
                    listening = true;
                    stopping = false;
                    activeInputId = sessionInputId;
                    activeSampleRate = result.sampleRate;
                    activeChannels = result.channels;
                    setKeepScreenOn(true);
                    chip = "Escuchando";
                    detail = "En directo · " + DeviceSelector.formatSampleRate(activeSampleRate)
                            + " · " + (activeChannels == 2 ? "2 canales" : "1 canal");
                    tone = TONE_LIVE;
                    updateRouteSummary();
                    render();
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    if (isFinishing() || isDestroyed()) return;
                    if (!starting) return;
                    starting = false;
                    stopping = false;
                    abandonAudioFocus();
                    String message = error.getMessage() == null
                            ? "No se pudo iniciar el audio."
                            : error.getMessage();
                    chip = "No se pudo iniciar";
                    detail = "Revisa la conexión USB del Zoom.";
                    tone = TONE_BAD;
                    setBanner(message);
                    render();
                });
            }
        });
    }

    private void stopListening(String reason) {
        if (stopping) return;
        if (!listening && !starting) return;
        listening = false;
        starting = false;
        stopping = true;
        activeInputId = -1;
        setKeepScreenOn(false);
        abandonAudioFocus();
        meterPeakDb = -90.0;
        levelMeter.reset();
        levelDb.setText("— dBFS");
        routedInput = null;
        routedOutput = null;
        routeWarningText = "";
        chip = "Deteniendo";
        detail = "Liberando audio…";
        tone = TONE_IDLE;
        render();

        audioExecutorExecute(() -> {
            engine.stop();
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) return;
                stopping = false;
                if (!"focus".equals(reason)) {
                    updateIdleStatus();
                }
                if (!"disconnect".equals(reason) && !"focus".equals(reason)) {
                    // El aviso de error de usuario se conserva hasta el siguiente PLAY.
                }
                updateRouteSummary();
                render();
            });
        });
    }

    private void setKeepScreenOn(boolean keepOn) {
        if (keepOn) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        } else {
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        }
    }

    private boolean requestAudioFocus() {
        if (audioManager == null) return true;
        AudioAttributes attributes = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                .build();
        int result;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                    .setAudioAttributes(attributes)
                    .setOnAudioFocusChangeListener(focusListener)
                    .build();
            result = audioManager.requestAudioFocus(focusRequest);
        } else {
            result = audioManager.requestAudioFocus(
                    focusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN);
        }
        return result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
    }

    private void abandonAudioFocus() {
        if (audioManager == null) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (focusRequest != null) {
                    audioManager.abandonAudioFocusRequest(focusRequest);
                    focusRequest = null;
                }
            } else {
                audioManager.abandonAudioFocus(focusListener);
            }
        } catch (Throwable ignored) {
        }
    }

    private String routeWarningText = "";

    private void setBanner(String text) {
        banner = text == null ? "" : text;
        bannerOpensSettings = false;
    }

    private void setBanner(String text, boolean opensSettings) {
        banner = text == null ? "" : text;
        bannerOpensSettings = opensSettings;
    }

    private void clearBanner() {
        banner = "";
        bannerOpensSettings = false;
    }

    private void clearTransientBanner() {
        if (bannerOpensSettings) return;
        banner = "";
    }

    private void updateRouteSummary() {
        String inputName = routedInput == null
                ? "—"
                : DeviceSelector.displayName(descriptorOf(routedInput));
        String outputName = routedOutput == null
                ? "—"
                : DeviceSelector.displayName(descriptorOf(routedOutput));
        if (listening && routedInput != null && routedOutput != null) {
            routeText.setText("Ruta real: " + inputName + " → " + outputName);
        } else if (listening && routedOutput != null) {
            routeText.setText("Ruta real: " + inputName + " → " + outputName);
        } else {
            routeText.setText("Ruta real: —");
        }

        if (listening && routedOutput != null) {
            AudioDeviceDescriptor out = descriptorOf(routedOutput);
            if (!DeviceSelector.isBuiltInSpeaker(out)) {
                routeWarningText = "La salida real es «" + DeviceSelector.displayName(out)
                        + "», no el altavoz interno. Revisa la salida seleccionada.";
            } else {
                routeWarningText = "";
            }
        } else {
            routeWarningText = "";
        }
    }

    private void render() {
        updateRouteSummary();
        statusTitle.setText(chip);
        statusDetail.setText(detail);
        setLedTone(tone);

        boolean busy = starting || stopping;
        inputSpinner.setEnabled(!busy && !listening);
        outputSpinner.setEnabled(!busy && !listening);
        primaryButton.setEnabled(!busy);
        primaryButton.setAlpha(busy ? 0.55f : 1f);
        primaryButton.setText(listening ? com.fraguio.soundrelay.R.string.stop
                : com.fraguio.soundrelay.R.string.play);
        primaryCaption.setText(listening
                ? com.fraguio.soundrelay.R.string.caption_live
                : com.fraguio.soundrelay.R.string.caption_idle);

        String shownBanner = !banner.isEmpty() ? banner : routeWarningText;
        if (shownBanner.isEmpty()) {
            bannerView.setVisibility(View.GONE);
            bannerView.setOnClickListener(null);
            bannerView.setClickable(false);
        } else {
            bannerView.setVisibility(View.VISIBLE);
            bannerView.setText(shownBanner);
            if (bannerOpensSettings) {
                bannerView.setOnClickListener(view -> openAppSettings());
                bannerView.setClickable(true);
            } else {
                bannerView.setOnClickListener(null);
                bannerView.setClickable(false);
            }
        }
    }

    private void setLedTone(String tone) {
        int color;
        if (TONE_LIVE.equals(tone)) {
            color = getColor(com.fraguio.soundrelay.R.color.coral);
        } else if (TONE_OK.equals(tone)) {
            color = getColor(com.fraguio.soundrelay.R.color.amber);
        } else if (TONE_WARN.equals(tone)) {
            color = getColor(com.fraguio.soundrelay.R.color.gold);
        } else if (TONE_BAD.equals(tone)) {
            color = getColor(com.fraguio.soundrelay.R.color.coral_deep);
        } else {
            color = getColor(com.fraguio.soundrelay.R.color.gold);
        }
        if (statusLed.getBackground() instanceof GradientDrawable) {
            GradientDrawable drawable = (GradientDrawable) statusLed.getBackground().mutate();
            drawable.setColor(color);
            statusLed.setBackground(drawable);
        }
    }

    private void openAppSettings() {
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + getPackageName()));
            startActivity(intent);
        } catch (Throwable ignored) {
        }
    }

    @Override
    public void onLevel(double db, double peakDb) {
        if (!listening || isDestroyed()) return;
        meterPeakDb = Math.max(peakDb, meterPeakDb - 0.35);
        double shownPeak = Math.max(peakDb, meterPeakDb);
        levelMeter.setLevel(db, shownPeak);
        levelDb.setText(DeviceSelector.formatDb(db, peakDb));
        if (peakDb > -0.5) {
            levelDb.setTextColor(getColor(com.fraguio.soundrelay.R.color.amber));
        } else {
            levelDb.setTextColor(getColor(com.fraguio.soundrelay.R.color.cream));
        }
    }

    @Override
    public void onRoute(AudioDeviceInfo input, AudioDeviceInfo output) {
        if (isDestroyed()) return;
        routedInput = input;
        routedOutput = output;
        if (listening) render();
    }

    @Override
    public void onError(String message) {
        if (isDestroyed()) return;
        if (!listening && !starting) return;
        listening = false;
        starting = false;
        stopping = false;
        activeInputId = -1;
        setKeepScreenOn(false);
        abandonAudioFocus();
        meterPeakDb = -90.0;
        levelMeter.reset();
        levelDb.setText("— dBFS");
        routedInput = null;
        routedOutput = null;
        routeWarningText = "";
        chip = "Audio detenido";
        detail = "La captura se ha interrumpido.";
        tone = TONE_BAD;
        setBanner(message == null || message.isEmpty()
                ? "El audio se ha detenido. Pulsa PLAY para reintentar."
                : message + " Pulsa PLAY para reintentar.");
        render();
        audioExecutorExecute(() -> engine.stop());
    }
}
