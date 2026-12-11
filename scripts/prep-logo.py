"""Re-render: make transparent and trim edges at the original resolution (no scaling),
save as **lossless WebP** to avoid the blur from upscaling and lossy compression."""
import os
from PIL import Image

BASE = r"C:\Users\Administrator\Desktop\Infinite N-反重力\Infinite N-反重力\assets"
src = os.path.join(BASE, "logo-neon.png")
out = os.path.join(BASE, "logo-neon-wm.webp")

img = Image.open(src).convert("RGBA")
px = img.load()
w, h = img.size
for y in range(h):
    for x in range(w):
        r, g, b, a = px[x, y]
        if r > 235 and g > 235 and b > 235:
            px[x, y] = (r, g, b, 0)
        elif r > 200 and g > 200 and b > 200:
            px[x, y] = (r, g, b, 120)

bbox = img.getbbox()
if bbox:
    img = img.crop(bbox)

# No scaling: keep the natural resolution; on screen it is 1:1 ~ 1.03x and stays sharp
img.save(out, "WEBP", lossless=True, quality=100, method=6)
print("size", img.size, "bytes", os.path.getsize(out))
