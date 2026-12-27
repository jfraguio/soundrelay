package com.fraguio.soundrelay;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.util.AttributeSet;
import android.view.View;

/** Tira de 16 LEDs rojos para el medidor de nivel, al estilo del panel Volca. */
public final class LevelMeterView extends View {
    private static final int LED_COUNT = 16;
    private static final int COLOR_OFF = Color.parseColor("#3a1714");
    private static final int COLOR_ON = Color.parseColor("#ff5f4f");
    private static final int COLOR_HOT = Color.parseColor("#ffb547");
    private static final int COLOR_CLIP = Color.parseColor("#fff1d6");

    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private double db = -90.0;
    private double peakDb = -90.0;
    private boolean clipping = false;

    public LevelMeterView(Context context) {
        super(context);
        init();
    }

    public LevelMeterView(Context context, AttributeSet attrs) {
        super(context, attrs);
        init();
    }

    public LevelMeterView(Context context, AttributeSet attrs, int defStyleAttr) {
        super(context, attrs, defStyleAttr);
        init();
    }

    private void init() {
        setWillNotDraw(false);
    }

    public void setLevel(double db, double peakDb) {
        this.db = db;
        this.peakDb = peakDb;
        this.clipping = Double.isFinite(peakDb) && peakDb > -0.5;
        invalidate();
    }

    public void reset() {
        db = -90.0;
        peakDb = -90.0;
        clipping = false;
        invalidate();
    }

    private static int ledsFor(double value) {
        if (!Double.isFinite(value)) return 0;
        double normalized = Math.max(0.0, Math.min(1.0, (value + 60.0) / 60.0));
        return (int) Math.round(normalized * LED_COUNT);
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        int width = getWidth();
        int height = getHeight();
        if (width <= 0 || height <= 0) return;

        float cy = height / 2f;
        float radius = Math.min(height * 0.26f, (width / (float) LED_COUNT) * 0.34f);
        radius = Math.max(2f, radius);
        float left = radius;
        float right = width - radius;
        float step = LED_COUNT > 1 ? (right - left) / (LED_COUNT - 1) : 0f;
        int active = Math.max(ledsFor(db), ledsFor(peakDb));

        for (int i = 0; i < LED_COUNT; i++) {
            float cx = left + step * i;
            boolean on = i < active;
            int color = COLOR_OFF;
            if (on) {
                if (i >= LED_COUNT - 2) {
                    color = clipping ? COLOR_CLIP : COLOR_HOT;
                } else {
                    color = COLOR_ON;
                }
            }
            paint.setColor(color);
            paint.setStyle(Paint.Style.FILL);
            canvas.drawCircle(cx, cy, on ? radius * 1.12f : radius, paint);

            if (on) {
                paint.setColor(Color.argb(60, 255, 120, 100));
                canvas.drawCircle(cx, cy, radius * 1.7f, paint);
            }
        }
    }
}
