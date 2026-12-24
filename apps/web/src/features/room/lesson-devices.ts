import { useCallback, useEffect, useMemo, useState } from "react";
import { useRoomContext } from "@livekit/components-react";
import { RoomEvent, Track, type LocalTrack, type Room } from "livekit-client";

import { deviceOptions, findDevice, type DeviceKind } from "./device-options.js";

/** Устройства урока: список с настоящими именами и то, что работает на самом деле. */

export * from "./device-options.js";

function localTrack(room: Room, kind: DeviceKind): LocalTrack | undefined {
  if (kind === "audiooutput") return undefined;
  const source = kind === "audioinput" ? Track.Source.Microphone : Track.Source.Camera;
  return room.localParticipant.getTrackPublication(source)?.track;
}

/**
 * Какое устройство сейчас в деле. Включено — спрашиваем саму дорожку: выбор мог
 * не сработать. Выключено — то, что включится следующим.
 */
function activeId(room: Room, kind: DeviceKind, chosen: string | null): string | null {
  const track = localTrack(room, kind);
  if (track && !track.isMuted) return track.getSourceTrackSettings().deviceId ?? chosen;
  return chosen;
}

export function useLessonDevices(chosen: Record<DeviceKind, string | null>) {
  const room = useRoomContext();
  /** `null` — ещё не спросили у браузера. */
  const [list, setList] = useState<MediaDeviceInfo[] | null>(null);
  const [, setVersion] = useState(0);

  const refresh = useCallback(() => {
    navigator.mediaDevices
      ?.enumerateDevices()
      .then(setList)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    refresh();
    navigator.mediaDevices?.addEventListener?.("devicechange", refresh);
    const rerender = () => setVersion((n) => n + 1);
    const events = [
      RoomEvent.ActiveDeviceChanged,
      RoomEvent.LocalTrackPublished,
      RoomEvent.LocalTrackUnpublished,
      RoomEvent.TrackMuted,
      RoomEvent.TrackUnmuted,
    ] as const;
    for (const e of events) room.on(e, rerender);
    return () => {
      navigator.mediaDevices?.removeEventListener?.("devicechange", refresh);
      for (const e of events) room.off(e, rerender);
    };
  }, [room, refresh]);

  const options = useMemo(
    () => ({
      audioinput: deviceOptions(list ?? [], "audioinput"),
      videoinput: deviceOptions(list ?? [], "videoinput"),
      audiooutput: deviceOptions(list ?? [], "audiooutput"),
    }),
    [list],
  );
  const current = (kind: DeviceKind) => findDevice(options[kind], activeId(room, kind, chosen[kind]));
  /** Камеры нет совсем. До разрешения браузер отдаёт её без имени и номера — это «есть». */
  const noCamera = list !== null && !list.some((d) => d.kind === "videoinput");
  return { options, current, refresh, noCamera };
}
