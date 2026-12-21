package render

// Пережатие готовой записи Egress после урока (2026-12-21).
//
// Egress пишет на лету до 3 Мбит/с: ~1 ГБ за 45 минут. После урока отдельный
// сервис (`rawrec compress`, ядра записи) пережимает файл в H.264 CRF 23:
// veryfast с облегчённым поиском движения (ref=1, subme=1, me=dia,
// lookahead 10) — на записи 21.12 тот же размер, что у veryfast (~9 раз
// меньше исходного, SSIM 0,996), но на 14 % быстрее: 45 минут урока —
// ~2,8 мин на 4 свободных ядрах записи. Звук копируется как есть.
// Несколько записей — одновременно (`Parallel`), очередь не копится.
//
// Результат пишется рядом (`<ключ>.compress.tmp.mp4`), проверяется
// (длительность, размер кадра, декодирование начала/середины/конца) и
// подменяет исходный файл атомарным rename под тем же ключом — ссылки,
// обложка и ретеншн не меняются. Не вышло меньше — исходный остаётся.

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"time"

	"matis/raw-recorder/internal/apiclient"
)

// Пережатый файл берём, только если он заметно меньше исходного.
const compressMinGain = 0.9

type CompressConfig struct {
	StorageRoot string
	WorkerID    string
	// Parallel — сколько записей пережимать одновременно.
	Parallel int
	// Threads — потоков x264 на одну запись (ядра делит ОС).
	Threads int
}

// RunCompress — Parallel независимых циклов «взять задание → пережать».
func RunCompress(ctx context.Context, cfg CompressConfig, api *apiclient.Client, log *slog.Logger) {
	if cfg.Parallel <= 0 {
		cfg.Parallel = 1
	}
	if cfg.Threads <= 0 {
		cfg.Threads = 4
	}
	var wg sync.WaitGroup
	for i := 0; i < cfg.Parallel; i++ {
		w := &Worker{cfg: Config{StorageRoot: cfg.StorageRoot, WorkerID: fmt.Sprintf("%s/%d", cfg.WorkerID, i)}, api: api, log: log}
		threads := cfg.Threads
		wg.Add(1)
		go func() {
			defer wg.Done()
			for ctx.Err() == nil {
				if w.tryCompress(ctx, threads) {
					continue
				}
				select {
				case <-ctx.Done():
				case <-time.After(3 * time.Second):
				}
			}
		}()
	}
	wg.Wait()
}

// tryCompress — взять и выполнить одно задание пережатия; false — заданий нет.
func (w *Worker) tryCompress(parent context.Context, threads int) bool {
	job, err := w.api.ClaimCompress(parent, w.cfg.WorkerID)
	if err != nil {
		if parent.Err() == nil {
			var httpErr *apiclient.HTTPError
			// Старый API без пережатия — молча ничего не делаем.
			if !(errors.As(err, &httpErr) && httpErr.Status == 404) {
				w.log.Warn("compress claim failed", "err", err)
			}
		}
		return false
	}
	if job == nil {
		return false
	}
	log := w.log.With("recordingId", job.RecordingID, "attempt", job.Attempt, "task", "compress")
	ctx, cancel := context.WithCancel(parent)
	defer cancel()
	go func() {
		t := time.NewTicker(30 * time.Second)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				hb, c := context.WithTimeout(ctx, 10*time.Second)
				if err := w.api.CompressHeartbeat(hb, job.RecordingID, job.LeaseID); errors.Is(err, apiclient.ErrLeaseLost) {
					log.Warn("compress lease lost")
					cancel()
				}
				c()
			}
		}
	}()

	started := time.Now()
	res, err := w.compress(ctx, job, threads, log)
	if ctx.Err() != nil && parent.Err() == nil && err != nil {
		return true // лиза потеряна — задание у другого
	}
	report, c := context.WithTimeout(context.Background(), 30*time.Second)
	defer c()
	if err != nil {
		var perm permanentError
		retryable := !errors.As(err, &perm)
		log.Error("compress failed", "err", err, "retryable", retryable)
		if rerr := w.api.CompressFailed(report, job.RecordingID, job.LeaseID, err.Error(), retryable); rerr != nil {
			log.Warn("compress failure report failed", "err", rerr)
		}
		return true
	}
	log.Info("compress done", "replaced", res.Replaced, "sizeBytes", res.SizeBytes,
		"originalSizeBytes", res.OriginalSizeBytes, "wallSec", round2(time.Since(started).Seconds()))
	if rerr := w.api.CompressFinished(report, job.RecordingID, job.LeaseID, res); rerr != nil {
		log.Error("compress finish report failed", "err", rerr)
	}
	return true
}

func (w *Worker) compress(ctx context.Context, job *apiclient.CompressJob, threads int, log *slog.Logger) (apiclient.CompressResult, error) {
	var res apiclient.CompressResult
	input := filepath.Join(w.cfg.StorageRoot, filepath.Clean("/"+job.StorageKey))
	st, err := os.Stat(input)
	if err != nil {
		if os.IsNotExist(err) {
			return res, permanentError{fmt.Errorf("no input: %w", err)}
		}
		return res, err
	}
	res.OriginalSizeBytes = st.Size()
	var cpu time.Duration
	src, err := probe(ctx, &cpu, input)
	if err != nil {
		return res, permanentError{fmt.Errorf("probe input: %w", err)}
	}
	if src.Video == "" || src.DurationSec <= 0 {
		return res, permanentError{fmt.Errorf("input has no video")}
	}
	tmp := input + ".compress.tmp.mp4"
	defer os.Remove(tmp)
	// Предел времени: вдвое дольше урока плюс 10 минут (ядра записи делит egress).
	limit := time.Duration(src.DurationSec*2)*time.Second + 10*time.Minute
	encCtx, c := context.WithTimeout(ctx, limit)
	defer c()
	args := []string{"-n", "19", "ffmpeg", "-nostdin", "-v", "error", "-y", "-i", input,
		"-map", "0:v:0", "-map", "0:a:0?",
		"-c:v", "libx264", "-preset", "veryfast", "-crf", strconv.Itoa(job.CRF),
		"-x264-params", "rc-lookahead=10:ref=1:subme=1:me=dia",
		"-pix_fmt", "yuv420p", "-threads", strconv.Itoa(threads),
		"-c:a", "copy", "-movflags", "+faststart", tmp}
	log.Info("compress start", "durationSec", round2(src.DurationSec), "sizeBytes", res.OriginalSizeBytes)
	if _, err := runTool(encCtx, &cpu, "nice", args...); err != nil {
		return res, fmt.Errorf("encode: %w", err)
	}
	out, err := verifyOutput(ctx, &cpu, tmp, src.DurationSec, src.Width, src.Height)
	if err != nil && src.Audio != "aac" {
		// Без AAC в исходнике verifyOutput строже, чем нужно: сверяем сами.
		out, err = probe(ctx, &cpu, tmp)
		if err == nil && (out.Video != "h264" || math.Abs(out.DurationSec-src.DurationSec) > math.Max(1.5, src.DurationSec*0.002)) {
			err = fmt.Errorf("unexpected output: video=%q duration %.2fs", out.Video, out.DurationSec)
		}
	}
	if err != nil {
		return res, fmt.Errorf("verify: %w", err)
	}
	ost, err := os.Stat(tmp)
	if err != nil {
		return res, err
	}
	res.DurationSec = &out.DurationSec
	if float64(ost.Size()) >= float64(res.OriginalSizeBytes)*compressMinGain {
		res.SizeBytes = res.OriginalSizeBytes
		return res, nil
	}
	_ = os.Chmod(tmp, 0o664)
	// Запись могли удалить, пока шло пережатие, — тогда не воскрешаем файл.
	if _, err := os.Stat(input); err != nil {
		return res, permanentError{fmt.Errorf("input gone before replace: %w", err)}
	}
	if err := os.Rename(tmp, input); err != nil {
		return res, fmt.Errorf("replace: %w", err)
	}
	res.Replaced = true
	res.SizeBytes = ost.Size()
	return res, nil
}
