using System.Buffers.Binary;
using System.IO.Compression;
using System.Text;

namespace RemotePad;

// The PNGs inside app.ico: copied into the icon theme by the installer, and decoded to raw pixels for the tray
// icon (a StatusNotifierItem takes ARGB pixmaps, so no image library is needed).
static class AppIcon
{
    static byte[]? ico;

    // The PNG stored for this size, or null when app.ico has none (or a BMP one).
    public static byte[]? Png(int size)
    {
        if (ico == null)
        {
            using var s = typeof(AppIcon).Assembly.GetManifestResourceStream("app.ico")!;
            var data = new byte[s.Length];
            s.ReadExactly(data);
            ico = data;
        }
        // ICONDIR (6 bytes), then 16 byte entries: width (0 = 256), ..., size at 8, offset at 12.
        for (int i = 0; i < BitConverter.ToUInt16(ico, 4); i++)
        {
            var e = 6 + i * 16;
            if ((ico[e] == 0 ? 256 : ico[e]) != size) continue;
            var at = BitConverter.ToInt32(ico, e + 12);
            var png = ico[at..(at + BitConverter.ToInt32(ico, e + 8))];
            return png.Length > 8 && png[1] == 'P' && png[2] == 'N' && png[3] == 'G' ? png : null;
        }
        return null;
    }

    // 8 bit RGBA or RGB without interlacing (what make_icon.py writes) to ARGB32 in network byte order, the
    // StatusNotifierItem pixmap format. Null for any other kind of PNG.
    public static byte[]? Argb(byte[] png, out int w, out int h)
    {
        w = h = 0;
        int bpp = 0;
        using var idat = new MemoryStream();
        for (int at = 8; at + 12 <= png.Length;)
        {
            var len = BinaryPrimitives.ReadInt32BigEndian(png.AsSpan(at));
            if (len < 0 || at + 12 + len > png.Length) return null;
            var type = Encoding.ASCII.GetString(png, at + 4, 4);
            var body = png.AsSpan(at + 8, len);
            if (type == "IHDR")
            {
                w = BinaryPrimitives.ReadInt32BigEndian(body);
                h = BinaryPrimitives.ReadInt32BigEndian(body[4..]);
                // bit depth 8, colour type 6 (RGBA) or 2 (RGB), no interlace
                bpp = body[8] == 8 && body[12] == 0 ? body[9] switch { 6 => 4, 2 => 3, _ => 0 } : 0;
                if (bpp == 0 || w is < 1 or > 1024 || h is < 1 or > 1024) return null;
            }
            else if (type == "IDAT") idat.Write(body);
            else if (type == "IEND") break;
            at += 12 + len;
        }
        if (bpp == 0) return null;

        var stride = w * bpp;
        var raw = new byte[(stride + 1) * h];
        idat.Position = 0;
        using (var z = new ZLibStream(idat, CompressionMode.Decompress)) z.ReadExactly(raw);

        // Undo the per row filters in place: each row starts with its filter type byte.
        var px = new byte[stride * h];
        for (int y = 0; y < h; y++)
        {
            var filter = raw[y * (stride + 1)];
            var src = raw.AsSpan(y * (stride + 1) + 1, stride);
            var row = px.AsSpan(y * stride, stride);
            var up = y > 0 ? px.AsSpan((y - 1) * stride, stride) : default;
            for (int x = 0; x < stride; x++)
            {
                int a = x >= bpp ? row[x - bpp] : 0, b = y > 0 ? up[x] : 0, c = x >= bpp && y > 0 ? up[x - bpp] : 0;
                row[x] = (byte)(src[x] + filter switch
                {
                    1 => a,
                    2 => b,
                    3 => (a + b) / 2,
                    4 => Paeth(a, b, c),
                    _ => 0,
                });
            }
        }

        var argb = new byte[w * h * 4];
        for (int i = 0, j = 0; i < px.Length; i += bpp, j += 4)
        {
            argb[j] = bpp == 4 ? px[i + 3] : (byte)255;
            argb[j + 1] = px[i];
            argb[j + 2] = px[i + 1];
            argb[j + 3] = px[i + 2];
        }
        return argb;
    }

    static int Paeth(int a, int b, int c)
    {
        int p = a + b - c, pa = Math.Abs(p - a), pb = Math.Abs(p - b), pc = Math.Abs(p - c);
        return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
    }
}
