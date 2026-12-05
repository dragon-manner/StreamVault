package site.streamvault.app;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.view.View;

/**
 * The TV player's time bar (PlayerActivity): what has played, what is
 * loaded, and — while the viewer is jumping with ← → — where the jump will
 * land, with its time and how far it is over the thumb. It draws only; the
 * activity decides what the keys do.
 */
final class SeekBarView extends View {
    private final Paint track = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint loaded = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint played = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint thumb = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint label = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint labelBack = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF rect = new RectF();
    private final float density;

    private long durationMs = 0;
    private long positionMs = 0;
    private long bufferedMs = 0;
    /** Where a jump being chosen lands, or -1. */
    private long targetMs = -1;

    SeekBarView(Context context, int accent) {
        super(context);
        density = context.getResources().getDisplayMetrics().density;
        track.setColor(0x40FFFFFF);
        loaded.setColor(0x66FFFFFF);
        played.setColor(accent);
        thumb.setColor(0xFFFFFFFF);
        label.setColor(0xFF000000);
        label.setTextSize(15 * density);
        label.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.BOLD));
        label.setTextAlign(Paint.Align.CENTER);
        labelBack.setColor(0xFFFFFFFF);
        setFocusable(true);
        setFocusableInTouchMode(false);
        setSoundEffectsEnabled(false);
        setContentDescription("Time bar");
    }

    void update(long positionMs, long bufferedMs, long durationMs) {
        this.positionMs = positionMs;
        this.bufferedMs = bufferedMs;
        this.durationMs = durationMs;
        invalidate();
    }

    void setTarget(long targetMs) {
        this.targetMs = targetMs;
        invalidate();
    }

    @Override
    protected void onMeasure(int widthSpec, int heightSpec) {
        // Room above the bar for the jump's label
        setMeasuredDimension(MeasureSpec.getSize(widthSpec), Math.round(56 * density));
    }

    private float fraction(long ms) {
        if (durationMs <= 0) return 0;
        return Math.max(0f, Math.min(1f, ms / (float) durationMs));
    }

    @Override
    protected void onDraw(Canvas canvas) {
        boolean focused = isFocused();
        float thumbRadius = (focused ? 9 : 6) * density;
        float left = thumbRadius;
        float right = getWidth() - thumbRadius;
        float width = right - left;
        float barHeight = (focused ? 6 : 4) * density;
        float centerY = getHeight() - 12 * density;
        float top = centerY - barHeight / 2;
        float bottom = centerY + barHeight / 2;
        float radius = barHeight / 2;

        rect.set(left, top, right, bottom);
        canvas.drawRoundRect(rect, radius, radius, track);
        rect.set(left, top, left + width * fraction(bufferedMs), bottom);
        canvas.drawRoundRect(rect, radius, radius, loaded);
        float playedX = left + width * fraction(positionMs);
        rect.set(left, top, playedX, bottom);
        canvas.drawRoundRect(rect, radius, radius, played);

        if (targetMs >= 0) {
            float targetX = left + width * fraction(targetMs);
            // The stretch the jump covers, brighter
            rect.set(Math.min(playedX, targetX), top, Math.max(playedX, targetX), bottom);
            canvas.drawRoundRect(rect, radius, radius, thumb);
            canvas.drawCircle(targetX, centerY, thumbRadius, thumb);
            long delta = (targetMs - positionMs) / 1000;
            String text = formatTime(targetMs) + "   " + (delta >= 0 ? "+" : "−") + formatDelta(Math.abs(delta));
            float textWidth = label.measureText(text);
            float padX = 10 * density;
            float boxHalf = textWidth / 2 + padX;
            float boxCenter = Math.max(boxHalf, Math.min(getWidth() - boxHalf, targetX));
            float boxBottom = centerY - thumbRadius - 6 * density;
            float boxTop = boxBottom - 28 * density;
            rect.set(boxCenter - boxHalf, boxTop, boxCenter + boxHalf, boxBottom);
            canvas.drawRoundRect(rect, 8 * density, 8 * density, labelBack);
            Paint.FontMetrics m = label.getFontMetrics();
            canvas.drawText(text, boxCenter, (boxTop + boxBottom) / 2 - (m.ascent + m.descent) / 2, label);
        } else if (focused) {
            canvas.drawCircle(playedX, centerY, thumbRadius, thumb);
        }
    }

    static String formatTime(long ms) {
        long total = Math.max(0, ms / 1000);
        long h = total / 3600;
        long m = (total % 3600) / 60;
        long s = total % 60;
        return h > 0 ? String.format(java.util.Locale.ROOT, "%d:%02d:%02d", h, m, s) : String.format(java.util.Locale.ROOT, "%d:%02d", m, s);
    }

    private static String formatDelta(long seconds) {
        if (seconds < 60) return seconds + " s";
        long m = seconds / 60;
        long s = seconds % 60;
        return s == 0 ? m + " min" : m + " min " + s + " s";
    }
}
