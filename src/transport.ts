import { Socket } from 'node:net';
import { Duplex } from 'node:stream';
import { Adb, AdbAuthType, AdbCommand, AdbDaemonTransport, AdbPacketHeader,
  AdbPacketSerializeStream, AdbSignatureAuthenticator, calculateChecksum,
  type AdbDaemonConnection, type AdbPacketInit } from '@yume-chan/adb';
import { BufferedTransformStream, Consumable, type ReadableStream, type WritableStream } from '@yume-chan/stream-extra';

const MAX_PACKET = 1024 * 1024;
export async function onDevice<T>(
  host: string, port: number, key: Uint8Array, timeoutMs: number,
  action: (adb: Adb) => Promise<T>, signal?: AbortSignal,
): Promise<T> {
  signal?.throwIfAborted();
  const socket = new Socket();
  const closed = new Promise<void>(resolve => socket.once('close', () => resolve()));
  const bytes = Duplex.toWeb(socket);
  let signed = false;
  const packets = new BufferedTransformStream(async stream => {
    const h = await AdbPacketHeader.deserialize(stream);
    if ((h.command ^ -1) !== h.magic || h.payloadLength > MAX_PACKET) {
      throw new Error('Invalid ADB packet header');
    }
    if (h.command === AdbCommand.Connect && !signed) throw new Error('Device did not require the configured RSA key');
    const payload = h.payloadLength ? await stream.readExactly(h.payloadLength) : new Uint8Array();
    if (h.checksum !== 0 && calculateChecksum(payload) !== h.checksum) throw new Error('Invalid ADB packet checksum');
    return { command:h.command, arg0:h.arg0, arg1:h.arg1, payload };
  });
  const serializer = new AdbPacketSerializeStream();
  const output = new Consumable.WritableStream<Uint8Array>({ write: v => out.write(v), close: () => out.close(),
    abort: reason => out.abort(reason) });
  const out = bytes.writable.getWriter();
  const encoder = serializer.writable.getWriter();
  // Bridge structurally equivalent Node and Tango Web Streams at the TCP boundary.
  const incoming = (bytes.readable as unknown as ReadableStream<Uint8Array>).pipeTo(packets.writable);
  const outgoing = serializer.readable.pipeTo(output);
  incoming.catch(() => socket.destroy());
  outgoing.catch(() => socket.destroy());
  const writable: WritableStream<Consumable<AdbPacketInit>> = new Consumable.WritableStream({
    async write(packet: AdbPacketInit) {
      if (packet.command === AdbCommand.Auth && packet.arg0 === AdbAuthType.Signature) signed = true;
      await Consumable.WritableStream.write(encoder,packet);
    },
    close: () => encoder.close(), abort: reason => encoder.abort(reason),
  });
  const conn: AdbDaemonConnection = { readable: packets.readable, writable };
  let timer: NodeJS.Timeout | undefined;
  let abort: (()=>void) | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { reject(new Error('ADB deadline exceeded')); }, timeoutMs);
    abort = () => reject(signal?.reason ?? new DOMException('ADB operation cancelled','AbortError'));
    signal?.addEventListener('abort', abort, {once:true});
  });
  try {
    const work = async () => {
      await new Promise<void>((resolve,reject) => {
        const earlyClose = () => reject(new Error('ADB socket closed before connection'));
        const err = (e: Error) => reject(e);
        socket.once('error',err);
        socket.once('close',earlyClose);
        socket.connect(port,host,() => { socket.off('error',err); socket.off('close',earlyClose); resolve(); });
      });
      const transport = await AdbDaemonTransport.authenticate({
        serial: 'configured-device', connection: conn, initialDelayedAckBytes: 0,
        authenticators:[AdbSignatureAuthenticator],
        credentialStore:{
          generateKey: () => {throw new Error('Key enrollment is not supported');},
          *iterateKeys(){yield {buffer:key};},
        },
      });
      const adb = new Adb(transport);
      const result = await action(adb);
      await adb.close();
      return result;
    };
    return await Promise.race([work(),limit]);
  } finally {
    if(timer) clearTimeout(timer);
    if(abort) signal?.removeEventListener('abort',abort);
    socket.destroy();
    await closed;
  }
}
