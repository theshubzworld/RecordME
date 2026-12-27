// Recordme Native Zero-Copy GPU Render Engine v1.0 (ShutDaCut D3D11/MF Architecture)
// Pipeline: MFSourceReader (NVDEC/D3D11VA) + FFmpeg RGBA fallback -> ID3D11Texture2D (VRAM)
//        -> HLSL Fused Compositor (Background/Aurora/Image + Rounded Screen Card + Drop Shadow
//           + Camera Zoom/Pan/3D Skew + Velocity Motion Blur + Blur Annotations + Webcam PiP/Split/Full)
//        -> Direct2D 1.1 + DirectWrite GPU Vector Overlays (Device Chrome, Custom Cursors,
//           Click Ripples/Echo/Spotlight, Text/Arrow Annotations, Keystroke HUD, Karaoke Captions)
//        -> ID3D11VideoProcessor (GPU BGRA Full Rec.709 -> NV12 Studio Rec.709)
//        -> Pipelined 12/24-slot NV12 VRAM Ring Buffer + Async Event Queries
//        -> MFSinkWriter (Direct D3D11 NVENC/AMF/QSV H.264 MFT) -> MP4

#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <wrl/client.h>
#include <d3d11.h>
#include <d3d11_1.h>
#include <dxgi1_2.h>
#include <d3dcompiler.h>
#include <d2d1_1.h>
#include <dwrite_3.h>
#include <wincodec.h>
#include <mfapi.h>
#include <mfidl.h>
#include <mfreadwrite.h>
#include <mferror.h>
#include <strmif.h>
#include <codecapi.h>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <deque>
#include <fstream>
#include <sstream>
#include <string>
#include <vector>
#include <timeapi.h>

#pragma comment(lib, "d3d11.lib")
#pragma comment(lib, "winmm.lib")
#pragma comment(lib, "dxgi.lib")
#pragma comment(lib, "d3dcompiler.lib")
#pragma comment(lib, "d2d1.lib")
#pragma comment(lib, "dwrite.lib")
#pragma comment(lib, "windowscodecs.lib")
#pragma comment(lib, "mfplat.lib")
#pragma comment(lib, "mfreadwrite.lib")
#pragma comment(lib, "mfuuid.lib")
#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "oleaut32.lib")
#pragma comment(lib, "strmiids.lib")

using Microsoft::WRL::ComPtr;

static constexpr float kPi = 3.14159265358979323846f;

static std::wstring utf8ToWide(const std::string& s) {
    if (s.empty()) return L"";
    int n = MultiByteToWideChar(CP_UTF8, 0, s.c_str(), (int)s.size(), nullptr, 0);
    std::wstring w(n, L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.c_str(), (int)s.size(), w.data(), n);
    return w;
}

static std::vector<std::string> splitLine(const std::string& s, char delim) {
    std::vector<std::string> out;
    size_t start = 0;
    while (true) {
        size_t pos = s.find(delim, start);
        if (pos == std::string::npos) {
            out.push_back(s.substr(start));
            break;
        }
        out.push_back(s.substr(start, pos - start));
        start = pos + 1;
    }
    return out;
}

static std::string unescapeField(const std::string& raw) {
    std::string out;
    out.reserve(raw.size());
    for (size_t i = 0; i < raw.size(); ++i) {
        if (raw[i] == '\\' && i + 1 < raw.size()) {
            char nxt = raw[i + 1];
            if (nxt == 'n') { out.push_back('\n'); ++i; continue; }
            if (nxt == 'p') { out.push_back('|'); ++i; continue; }
            if (nxt == '\\') { out.push_back('\\'); ++i; continue; }
        }
        out.push_back(raw[i]);
    }
    return out;
}

struct RGBA {
    float r = 0.0f, g = 0.0f, b = 0.0f, a = 1.0f;
};

static RGBA parseCssColor(const std::string& raw, RGBA fallback = { 0, 0, 0, 1 }) {
    size_t s = raw.find_first_not_of(" \t\r\n");
    if (s == std::string::npos) return fallback;
    size_t e = raw.find_last_not_of(" \t\r\n");
    std::string h = raw.substr(s, e - s + 1);
    std::string low = h;
    std::transform(low.begin(), low.end(), low.begin(), [](unsigned char c) { return (char)std::tolower(c); });

    if (low == "transparent" || low == "none") return { 0, 0, 0, 0 };

    if (low.rfind("rgba(", 0) == 0 || low.rfind("rgb(", 0) == 0) {
        size_t lp = low.find('(');
        size_t rp = low.find(')');
        if (lp != std::string::npos && rp != std::string::npos && rp > lp) {
            std::string body = low.substr(lp + 1, rp - lp - 1);
            float cr = 0, cg = 0, cb = 0, ca = 1.0f;
            int m = sscanf_s(body.c_str(), " %f , %f , %f , %f", &cr, &cg, &cb, &ca);
            if (m >= 3) {
                return {
                    std::clamp(cr / 255.0f, 0.0f, 1.0f),
                    std::clamp(cg / 255.0f, 0.0f, 1.0f),
                    std::clamp(cb / 255.0f, 0.0f, 1.0f),
                    (m >= 4) ? std::clamp(ca, 0.0f, 1.0f) : 1.0f
                };
            }
        }
    }

    if (!h.empty() && h[0] == '#') h = h.substr(1);
    if (h.size() >= 2 && h[0] == '0' && (h[1] == 'x' || h[1] == 'X')) h = h.substr(2);
    if (h.size() == 3 || h.size() == 4) {
        std::string exp;
        for (char ch : h) { exp.push_back(ch); exp.push_back(ch); }
        h = exp;
    }

    unsigned int v = 0;
    if (h.size() == 8 && sscanf_s(h.c_str(), "%x", &v) == 1) {
        return {
            ((v >> 24) & 0xFF) / 255.0f,
            ((v >> 16) & 0xFF) / 255.0f,
            ((v >> 8) & 0xFF) / 255.0f,
            (v & 0xFF) / 255.0f
        };
    }
    if (h.size() == 6 && sscanf_s(h.c_str(), "%x", &v) == 1) {
        return {
            ((v >> 16) & 0xFF) / 255.0f,
            ((v >> 8) & 0xFF) / 255.0f,
            (v & 0xFF) / 255.0f,
            1.0f
        };
    }
    return fallback;
}

static D2D1_COLOR_F toD2D(const RGBA& c, float alphaMul = 1.0f) {
    return D2D1::ColorF(c.r, c.g, c.b, std::clamp(c.a * alphaMul, 0.0f, 1.0f));
}

// ── Manifest Data Structures ──────────────────────────────────────────────────

struct BgOrbSpec {
    float x = 0.5f, y = 0.5f, r = 0.5f, alpha = 0.4f;
    RGBA color;
};

struct ClickSpec {
    double tMs = 0.0;
    float x = 0.5f, y = 0.5f;
};

struct KeySpec {
    double tMs = 0.0;
    bool isShortcut = false;
    std::string combo;
};

struct AnnotationSpec {
    int type = 0; // 0=blur, 1=text, 2=arrow
    double startMs = 0.0, endMs = 0.0;
    float x = 0.0f, y = 0.0f, w = 0.1f, h = 0.1f;
    RGBA color = { 0.96f, 0.77f, 0.09f, 1.0f };
    RGBA bgColor = { 0.047f, 0.055f, 0.078f, 0.86f };
    bool bgTransparent = false;
    float blurStrength = 18.0f;
    float fontSize = 24.0f;
    float arrowAngle = -35.0f;
    std::string text;
};

struct CaptionWordSpec {
    double startMs = 0.0, endMs = 0.0;
    std::string word;
};

struct CaptionSpec {
    double startMs = 0.0, endMs = 0.0;
    std::string text;
    std::vector<CaptionWordSpec> words;
};

struct FrameSpec {
    int index = 0;
    double tMs = 0.0;
    double srcMs = 0.0;
    float zoomScale = 1.0f;
    float camX = 0.0f;
    float camY = 0.0f;
    float skewX = 0.0f;
    float skewY = 0.0f;
    float blurPx = 0.0f;
    int webcamLayout = 0; // 0=hidden, 1=pip, 2=split, 3=fullscreen
    bool cursorVisible = false;
    float cursorX = 0.5f;
    float cursorY = 0.5f;
    float cursorSway = 0.0f;
    float cursorBounce = 0.0f;
    float cursorAlpha = 1.0f;
};

struct MediaStreamSpec {
    std::string filePath;
    int srcW = 1920;
    int srcH = 1080;
    double srcFps = 30.0;
    bool forceFfmpegPipe = false;
    bool useBt601 = false;
};

struct RenderJob {
    std::string outputPath;
    std::string ffmpegPath;
    int width = 1920;
    int height = 1080;
    int fps = 30;
    int bitrateBps = 14000000;
    int gopFrames = 60;
    int qualityVsSpeed = 70;

    MediaStreamSpec screen;
    bool hasWebcam = false;
    MediaStreamSpec webcam;

    // Background
    int bgType = 0; // 0=solid, 1=gradient, 2=aurora, 3=image
    RGBA bgSolid = { 0.078f, 0.082f, 0.106f, 1.0f };
    float bgAngleDeg = 135.0f;
    RGBA bgStop0, bgStop1, bgStop2;
    std::string bgImagePath;
    float bgBlurPx = 0.0f;
    std::vector<BgOrbSpec> bgOrbs;

    // Screen card & device frame
    float padding = 64.0f;
    float borderRadius = 20.0f;
    float shadowIntensity = 0.72f;
    int deviceFrame = 0; // 0=none, 1=macos-dark, 2=browser-minimal, 3=obsidian-bezel, 4=studio-phone
    std::string deviceFrameTitle = "Recordme Studio";

    // Cursor config
    bool cursorShow = true;
    int cursorStyle = 0; // 0=obsidian-gold, 1=studio-classic, 2=amber-pointer, 3=minimal-dot, 4=glass-halo, 5=precision-cross
    float cursorSize = 1.25f;
    int clickEffect = 0; // 0=none, 1=ripple, 2=echo, 3=spotlight
    RGBA clickEffectColor = { 0.96f, 0.77f, 0.09f, 1.0f };
    bool spotlightHalo = false;

    // Webcam config
    bool webcamEnabled = false;
    int webcamCorner = 1; // 0=bottom-left, 1=bottom-right, 2=top-left, 3=top-right
    float webcamSize = 0.2f;
    float webcamRoundness = 0.25f;
    bool webcamMirror = true;
    float webcamShadow = 0.7f;
    bool webcamReactToZoom = true;
    bool webcamBgBlur = false;
    RGBA webcamBorderColor = { 0.96f, 0.77f, 0.09f, 0.7f };

    // Keystroke HUD config
    int keyMode = 0; // 0=off, 1=shortcuts, 2=all
    int keyPos = 0; // 0=bottom-center, 1=bottom-left, 2=bottom-right, 3=top-center
    float keyScale = 1.0f;
    double keyDurationMs = 1400.0;

    // Caption config
    bool capEnabled = false;
    float capFontSize = 36.0f;
    int capAnim = 2; // 0=none, 1=fade, 2=karaoke, 3=pop
    RGBA capTextColor = { 1, 1, 1, 1 };
    RGBA capHighlightColor = { 0.98f, 0.80f, 0.08f, 1.0f };
    RGBA capBgColor = { 0.04f, 0.05f, 0.07f, 0.80f };
    bool capBgTransparent = false;
    float capBottomOffset = 0.08f;

    std::vector<ClickSpec> clicks;
    std::vector<KeySpec> keys;
    std::vector<AnnotationSpec> annotations;
    std::vector<CaptionSpec> captions;
    std::vector<FrameSpec> frames;
};

static int parseDeviceFrame(const std::string& s) {
    if (s == "macos-dark") return 1;
    if (s == "browser-minimal") return 2;
    if (s == "obsidian-bezel") return 3;
    if (s == "studio-phone") return 4;
    return 0;
}

static int parseCursorStyle(const std::string& s) {
    if (s == "studio-classic") return 1;
    if (s == "amber-pointer") return 2;
    if (s == "minimal-dot") return 3;
    if (s == "glass-halo") return 4;
    if (s == "precision-cross") return 5;
    return 0;
}

static int parseClickEffect(const std::string& s) {
    if (s == "ripple") return 1;
    if (s == "echo") return 2;
    if (s == "spotlight") return 3;
    return 0;
}

static int parseWebcamCorner(const std::string& s) {
    if (s == "bottom-left") return 0;
    if (s == "top-left") return 2;
    if (s == "top-right") return 3;
    return 1;
}

static int parseKeyPos(const std::string& s) {
    if (s == "bottom-left") return 1;
    if (s == "bottom-right") return 2;
    if (s == "top-center") return 3;
    return 0;
}

static int parseCapAnim(const std::string& s) {
    if (s == "fade") return 1;
    if (s == "karaoke") return 2;
    if (s == "pop") return 3;
    return 0;
}

static bool loadRenderManifest(const std::string& path, RenderJob& job) {
    std::ifstream in(utf8ToWide(path), std::ios::binary);
    if (!in.is_open()) return false;

    std::string line;
    while (std::getline(in, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line.empty() || line[0] == '#') continue;
        auto cols = splitLine(line, '|');
        if (cols.empty()) continue;
        const std::string& tag = cols[0];

        if (tag == "OUT" && cols.size() >= 8) {
            job.outputPath = cols[1];
            job.width = std::max(2, std::stoi(cols[2]) & ~1);
            job.height = std::max(2, std::stoi(cols[3]) & ~1);
            job.fps = std::clamp(std::stoi(cols[4]), 1, 120);
            job.bitrateBps = std::clamp(std::stoi(cols[5]), 1000000, 120000000);
            job.gopFrames = std::max(15, std::stoi(cols[6]));
            job.qualityVsSpeed = std::clamp(std::stoi(cols[7]), 10, 100);
        } else if (tag == "FFMPEG" && cols.size() >= 2) {
            job.ffmpegPath = cols[1];
        } else if (tag == "SCREEN" && cols.size() >= 7) {
            job.screen.filePath = cols[1];
            job.screen.srcW = std::max(2, std::stoi(cols[2]));
            job.screen.srcH = std::max(2, std::stoi(cols[3]));
            job.screen.srcFps = std::max(1.0, std::stod(cols[4]));
            job.screen.forceFfmpegPipe = (std::stoi(cols[5]) != 0);
            job.screen.useBt601 = (std::stoi(cols[6]) != 0);
        } else if (tag == "WEBCAM" && cols.size() >= 7) {
            job.hasWebcam = !cols[1].empty();
            job.webcam.filePath = cols[1];
            job.webcam.srcW = std::max(2, std::stoi(cols[2]));
            job.webcam.srcH = std::max(2, std::stoi(cols[3]));
            job.webcam.srcFps = std::max(1.0, std::stod(cols[4]));
            job.webcam.forceFfmpegPipe = (std::stoi(cols[5]) != 0);
            job.webcam.useBt601 = (std::stoi(cols[6]) != 0);
        } else if (tag == "BG" && cols.size() >= 9) {
            if (cols[1] == "solid") job.bgType = 0;
            else if (cols[1] == "gradient") job.bgType = 1;
            else if (cols[1] == "aurora") job.bgType = 2;
            else if (cols[1] == "image") job.bgType = 3;
            job.bgSolid = parseCssColor(cols[2], { 0.078f, 0.082f, 0.106f, 1.0f });
            job.bgAngleDeg = std::stof(cols[3]);
            job.bgStop0 = parseCssColor(cols[4], { 0.06f, 0.06f, 0.13f, 1.0f });
            job.bgStop1 = parseCssColor(cols[5], { 0.14f, 0.10f, 0.31f, 1.0f });
            job.bgStop2 = parseCssColor(cols[6], job.bgStop1);
            job.bgImagePath = cols[7];
            job.bgBlurPx = std::max(0.0f, std::stof(cols[8]));
        } else if (tag == "BGORB" && cols.size() >= 6) {
            BgOrbSpec o;
            o.x = std::stof(cols[1]);
            o.y = std::stof(cols[2]);
            o.r = std::stof(cols[3]);
            o.color = parseCssColor(cols[4], { 0.5f, 0.3f, 0.9f, 1.0f });
            o.alpha = std::stof(cols[5]);
            job.bgOrbs.push_back(o);
        } else if (tag == "CARD" && cols.size() >= 6) {
            job.padding = std::max(0.0f, std::stof(cols[1]));
            job.borderRadius = std::max(0.0f, std::stof(cols[2]));
            job.shadowIntensity = std::clamp(std::stof(cols[3]), 0.0f, 1.0f);
            job.deviceFrame = parseDeviceFrame(cols[4]);
            job.deviceFrameTitle = unescapeField(cols[5]);
        } else if (tag == "CURSOR_CFG" && cols.size() >= 7) {
            job.cursorShow = (std::stoi(cols[1]) != 0);
            job.cursorStyle = parseCursorStyle(cols[2]);
            job.cursorSize = std::clamp(std::stof(cols[3]), 0.3f, 4.0f);
            job.clickEffect = parseClickEffect(cols[4]);
            job.clickEffectColor = parseCssColor(cols[5], { 0.96f, 0.77f, 0.09f, 1.0f });
            job.spotlightHalo = (std::stoi(cols[6]) != 0);
        } else if (tag == "WEBCAM_CFG" && cols.size() >= 10) {
            job.webcamEnabled = (std::stoi(cols[1]) != 0);
            job.webcamCorner = parseWebcamCorner(cols[2]);
            job.webcamSize = std::clamp(std::stof(cols[3]), 0.05f, 0.6f);
            job.webcamRoundness = std::clamp(std::stof(cols[4]), 0.0f, 1.0f);
            job.webcamMirror = (std::stoi(cols[5]) != 0);
            job.webcamShadow = std::clamp(std::stof(cols[6]), 0.0f, 1.0f);
            job.webcamReactToZoom = (std::stoi(cols[7]) != 0);
            job.webcamBgBlur = (std::stoi(cols[8]) != 0);
            job.webcamBorderColor = parseCssColor(cols[9], { 0.96f, 0.77f, 0.09f, 0.7f });
        } else if (tag == "KEY_CFG" && cols.size() >= 5) {
            if (cols[1] == "shortcuts") job.keyMode = 1;
            else if (cols[1] == "all") job.keyMode = 2;
            else job.keyMode = 0;
            job.keyPos = parseKeyPos(cols[2]);
            job.keyScale = std::clamp(std::stof(cols[3]), 0.4f, 3.0f);
            job.keyDurationMs = std::max(200.0, std::stod(cols[4]));
        } else if (tag == "CAP_CFG" && cols.size() >= 8) {
            job.capEnabled = (std::stoi(cols[1]) != 0);
            job.capFontSize = std::clamp(std::stof(cols[2]), 12.0f, 120.0f);
            job.capAnim = parseCapAnim(cols[3]);
            job.capTextColor = parseCssColor(cols[4], { 1, 1, 1, 1 });
            job.capHighlightColor = parseCssColor(cols[5], { 0.98f, 0.80f, 0.08f, 1.0f });
            job.capBgTransparent = (cols[6] == "transparent" || cols[6] == "none");
            job.capBgColor = parseCssColor(cols[6], { 0.04f, 0.05f, 0.07f, 0.80f });
            job.capBottomOffset = std::clamp(std::stof(cols[7]), 0.01f, 0.45f);
        } else if (tag == "CLICK" && cols.size() >= 4) {
            ClickSpec ck;
            ck.tMs = std::stod(cols[1]);
            ck.x = std::stof(cols[2]);
            ck.y = std::stof(cols[3]);
            job.clicks.push_back(ck);
        } else if (tag == "KEY" && cols.size() >= 4) {
            KeySpec k;
            k.tMs = std::stod(cols[1]);
            k.isShortcut = (std::stoi(cols[2]) != 0);
            k.combo = unescapeField(cols[3]);
            job.keys.push_back(std::move(k));
        } else if (tag == "ANN" && cols.size() >= 14) {
            AnnotationSpec a;
            if (cols[1] == "blur") a.type = 0;
            else if (cols[1] == "text") a.type = 1;
            else a.type = 2;
            a.startMs = std::stod(cols[2]);
            a.endMs = std::stod(cols[3]);
            a.x = std::stof(cols[4]);
            a.y = std::stof(cols[5]);
            a.w = std::stof(cols[6]);
            a.h = std::stof(cols[7]);
            a.color = parseCssColor(cols[8], { 0.96f, 0.77f, 0.09f, 1.0f });
            a.bgTransparent = (cols[9] == "transparent" || cols[9] == "none");
            a.bgColor = parseCssColor(cols[9], { 0.047f, 0.055f, 0.078f, 0.86f });
            a.blurStrength = std::stof(cols[10]);
            a.fontSize = std::stof(cols[11]);
            a.arrowAngle = std::stof(cols[12]);
            a.text = unescapeField(cols[13]);
            job.annotations.push_back(std::move(a));
        } else if (tag == "CAP" && cols.size() >= 4) {
            CaptionSpec c;
            c.startMs = std::stod(cols[1]);
            c.endMs = std::stod(cols[2]);
            c.text = unescapeField(cols[3]);
            job.captions.push_back(std::move(c));
        } else if (tag == "CAPW" && cols.size() >= 5) {
            int idx = std::stoi(cols[1]);
            if (idx >= 0 && idx < (int)job.captions.size()) {
                CaptionWordSpec w;
                w.startMs = std::stod(cols[2]);
                w.endMs = std::stod(cols[3]);
                w.word = unescapeField(cols[4]);
                job.captions[idx].words.push_back(std::move(w));
            }
        } else if (tag == "FRAME" && cols.size() >= 17) {
            FrameSpec f;
            f.index = std::stoi(cols[1]);
            f.tMs = std::stod(cols[2]);
            f.srcMs = std::stod(cols[3]);
            f.zoomScale = std::stof(cols[4]);
            f.camX = std::stof(cols[5]);
            f.camY = std::stof(cols[6]);
            f.skewX = std::stof(cols[7]);
            f.skewY = std::stof(cols[8]);
            f.blurPx = std::stof(cols[9]);
            f.webcamLayout = std::stoi(cols[10]);
            f.cursorVisible = (std::stoi(cols[11]) != 0);
            f.cursorX = std::stof(cols[12]);
            f.cursorY = std::stof(cols[13]);
            f.cursorSway = std::stof(cols[14]);
            f.cursorBounce = std::stof(cols[15]);
            f.cursorAlpha = std::stof(cols[16]);
            job.frames.push_back(f);
        }
    }
    return !job.outputPath.empty() && !job.screen.filePath.empty() && !job.frames.empty();
}

// ── HLSL Shaders (100% GPU VRAM) ──────────────────────────────────────────────

static const char* HLSL_FULLSCREEN_VS = R"(
struct VSOut {
    float4 pos : SV_POSITION;
    float2 uv  : TEXCOORD0;
};
VSOut mainVS(uint vid : SV_VertexID) {
    VSOut o;
    float2 p = float2((vid == 1) ? 3.0 : -1.0, (vid == 2) ? -3.0 : 1.0);
    o.pos = float4(p, 0.0, 1.0);
    o.uv = float2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
    return o;
}
)";

// Pass 1: Background (solid / linear gradient / animated aurora mesh / cover-fit image with optional blur)
static const char* HLSL_BG_PS = R"(
Texture2D<float4> texBgImg : register(t0);
SamplerState linSmp : register(s0);

cbuffer BgCB : register(b0) {
    float4 dimsAndMode;  // x=w, y=h, z=bgType(0=solid,1=grad,2=aurora,3=img), w=timeSec
    float4 solidAndAng;  // xyz=solidRGB, w=angleRad
    float4 stop0;        // rgb, imgW
    float4 stop1;        // rgb, imgH
    float4 stop2;        // rgb, blurPx
    float4 orbCount;     // x=count (up to 6), y=hasImg, z=0, w=0
    float4 orbPosR[6];   // xy=normPos, z=radiusFrac, w=alpha
    float4 orbColor[6];  // rgb, unused
};

struct VSOut { float4 pos : SV_POSITION; float2 uv : TEXCOORD0; };

float4 mainPS(VSOut inp) : SV_TARGET {
    float W = dimsAndMode.x;
    float H = dimsAndMode.y;
    int mode = (int)(dimsAndMode.z + 0.5);
    float2 px = inp.uv * float2(W, H);

    if (mode == 0) {
        return float4(solidAndAng.xyz, 1.0);
    }

    if (mode == 3 && orbCount.y > 0.5) {
        float imgRatio = max(0.001, stop0.w / max(1.0, stop1.w));
        float canRatio = W / max(1.0, H);
        float2 uv = inp.uv;
        if (imgRatio > canRatio) {
            float scale = canRatio / imgRatio;
            uv.x = (uv.x - 0.5) * scale + 0.5;
        } else {
            float scale = imgRatio / canRatio;
            uv.y = (uv.y - 0.5) * scale + 0.5;
        }
        float blurPx = stop2.w;
        if (blurPx > 0.5) {
            float2 stepUv = float2(blurPx / W, blurPx / H) * 0.45;
            float4 acc = texBgImg.Sample(linSmp, saturate(uv)) * 0.22;
            static const float2 dirs[8] = {
                float2(1,0), float2(-1,0), float2(0,1), float2(0,-1),
                float2(0.707,0.707), float2(-0.707,0.707), float2(0.707,-0.707), float2(-0.707,-0.707)
            };
            [unroll]
            for (int k = 0; k < 8; ++k) {
                acc += texBgImg.Sample(linSmp, saturate(uv + dirs[k] * stepUv)) * 0.06;
                acc += texBgImg.Sample(linSmp, saturate(uv + dirs[k] * stepUv * 2.0)) * 0.0375;
            }
            return float4(acc.rgb, 1.0);
        }
        return float4(texBgImg.Sample(linSmp, saturate(uv)).rgb, 1.0);
    }

    // Linear gradient matching Canvas2D drawBackgroundDirect
    float ang = solidAndAng.w;
    float2 gvec = float2(cos(ang) * W, sin(ang) * H);
    float2 p0 = float2(W, H) * 0.5 - gvec * 0.5;
    float denom = max(1.0, dot(gvec, gvec));
    float t = saturate(dot(px - p0, gvec) / denom);
    float3 col;
    if (t <= 0.55) {
        col = lerp(stop0.rgb, stop1.rgb, t / 0.55);
    } else {
        col = lerp(stop1.rgb, stop2.rgb, (t - 0.55) / 0.45);
    }

    if (mode == 2) {
        float at = dimsAndMode.w / 2.4;
        float maxDim = max(W, H);
        int n = min(6, (int)(orbCount.x + 0.5));
        [loop]
        for (int i = 0; i < n; ++i) {
            float phase = (float)i * 1.4;
            float cx = W * (orbPosR[i].x + 0.08 * sin(at + phase));
            float cy = H * (orbPosR[i].y + 0.07 * cos(at * 0.85 + phase));
            float rad = max(1.0, maxDim * orbPosR[i].z);
            float d = saturate(length(px - float2(cx, cy)) / rad);
            float a = (1.0 - d) * orbPosR[i].w;
            col = lerp(col, orbColor[i].rgb, saturate(a));
        }
    }
    return float4(col, 1.0);
}
)";

// Pass 2: Fused Screen Card + Camera Transform (Zoom/Pan/3D Skew) + Analytical Drop Shadow + Video + Glass Rim
static const char* HLSL_SCREEN_CARD_PS = R"(
Texture2D<float>  texY    : register(t0);
Texture2D<float2> texUV   : register(t1);
Texture2D<float4> texRgba : register(t2);
SamplerState linSmp : register(s0);

cbuffer ScreenCardCB : register(b0) {
    float4 outDims;     // x=W, y=H, z=scaleUnit, w=isRgba(0/1)
    float4 cam0;        // x=zoomScale, y=camX, z=camY, w=blurPx
    float4 cam1;        // x=skewX, y=skewY, z=uvMaxX, w=uvMaxY
    float4 frameRect;   // x=frameX, y=frameY, z=frameW, w=frameH
    float4 videoRect;   // x=videoX, y=videoY, z=videoW, w=videoH
    float4 style0;      // x=radiusPx, y=shadowIntensity, z=useBt601(0/1), w=padPx
};

struct VSOut { float4 pos : SV_POSITION; float2 uv : TEXCOORD0; };

float sdRoundBox(float2 p, float2 b, float r) {
    float2 q = abs(p) - b + float2(r, r);
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

float3 decodeNv12(float yVal, float2 uvVal, bool bt601) {
    float Y = (yVal - (16.0 / 255.0)) * (255.0 / 219.0);
    float Cb = (uvVal.x - (128.0 / 255.0)) * (255.0 / 224.0);
    float Cr = (uvVal.y - (128.0 / 255.0)) * (255.0 / 224.0);
    float3 rgb;
    if (bt601) {
        rgb.r = Y + 1.402 * Cr;
        rgb.g = Y - 0.344136 * Cb - 0.714136 * Cr;
        rgb.b = Y + 1.772 * Cb;
    } else {
        rgb.r = Y + 1.5748 * Cr;
        rgb.g = Y - 0.187324 * Cb - 0.468124 * Cr;
        rgb.b = Y + 1.8556 * Cb;
    }
    return saturate(rgb);
}

float3 sampleVideo(float2 vuv) {
    float2 suv = saturate(vuv) * cam1.zw;
    if (outDims.w > 0.5) {
        return texRgba.Sample(linSmp, suv).rgb;
    }
    bool bt601 = (style0.z > 0.5);
    return decodeNv12(texY.Sample(linSmp, suv), texUV.Sample(linSmp, suv), bt601);
}

float4 mainPS(VSOut inp) : SV_TARGET {
    float W = outDims.x;
    float H = outDims.y;
    float scaleUnit = outDims.z;
    float2 screenPx = inp.uv * float2(W, H);

    // Invert forward camera transform:
    // screenPx = center + scale * M_skew * (worldPx - cam)
    // where M_skew = [ [1, skewX], [skewY, 1] ]
    float z = max(0.01, cam0.x);
    float2 q = (screenPx - float2(W * 0.5, H * 0.5)) / z;
    float sx = cam1.x;
    float sy = cam1.y;
    float det = max(0.001, 1.0 - sx * sy);
    float2 unskewed = float2(q.x - sx * q.y, -sy * q.x + q.y) / det;
    float2 wp = unskewed + float2(cam0.y, cam0.z);

    float2 fCenter = frameRect.xy + frameRect.zw * 0.5;
    float2 fHalf = frameRect.zw * 0.5;
    float rad = min(style0.x, min(fHalf.x, fHalf.y));
    float dist = sdRoundBox(wp - fCenter, fHalf, rad);

    // Analytical drop shadow outside card (matches Canvas2D shadowBlur=54*scaleUnit, offsetY=22*scaleUnit)
    float4 outCol = float4(0, 0, 0, 0);
    float shadowInt = style0.y;
    if (shadowInt > 0.01 && style0.w > 2.0 && dist > -2.0) {
        float2 sOffset = float2(0.0, 22.0 * scaleUnit);
        float sDist = sdRoundBox(wp - sOffset - fCenter, fHalf, rad);
        float sBlur = max(1.0, 54.0 * scaleUnit * shadowInt);
        // Smooth Gaussian-like falloff matching Canvas2D shadowBlur
        float t = saturate(0.5 - sDist / (sBlur * 1.15));
        float shadowAlpha = t * t * (3.0 - 2.0 * t) * 0.72 * shadowInt;
        outCol = float4(0.0, 0.0, 0.0, shadowAlpha);
    }

    // Anti-aliased card coverage (1px feather in screen space)
    float aa = max(0.75, 1.0 / z);
    float cardAlpha = saturate(0.5 - dist / aa);
    if (cardAlpha <= 0.001) {
        return outCol;
    }

    // Card interior: base backing #090A0E, plus screen video inside videoRect
    float3 cardRgb = float3(9.0, 10.0, 14.0) / 255.0;
    if (wp.x >= videoRect.x - 1.0 && wp.x <= videoRect.x + videoRect.z + 1.0 &&
        wp.y >= videoRect.y - 1.0 && wp.y <= videoRect.y + videoRect.w + 1.0) {
        float2 vuv = (wp - videoRect.xy) / max(float2(1.0, 1.0), videoRect.zw);
        float blurPx = cam0.w;
        if (blurPx > 0.15) {
            float2 stepUv = float2(blurPx / max(1.0, videoRect.z), blurPx / max(1.0, videoRect.w));
            float3 acc = sampleVideo(vuv) * 0.28;
            static const float2 dirs[8] = {
                float2(1,0), float2(-1,0), float2(0,1), float2(0,-1),
                float2(0.707,0.707), float2(-0.707,0.707), float2(0.707,-0.707), float2(-0.707,-0.707)
            };
            [unroll]
            for (int k = 0; k < 8; ++k) {
                acc += sampleVideo(vuv + dirs[k] * stepUv) * 0.09;
            }
            cardRgb = acc;
        } else {
            cardRgb = sampleVideo(vuv);
        }
    }

    // Subtle crisp glass rim (rgba(255,255,255,0.12), width = max(1, 1.5*scaleUnit))
    float rimW = max(1.0, 1.5 * scaleUnit);
    if (dist > -rimW - aa && dist <= aa) {
        float rimMask = saturate((dist + rimW + aa) / aa) * cardAlpha;
        cardRgb = lerp(cardRgb, float3(1.0, 1.0, 1.0), 0.12 * rimMask);
    }

    // Composite card over shadow using premultiplied-equivalent straight alpha blend
    float finalA = cardAlpha + outCol.a * (1.0 - cardAlpha);
    float3 finalRgb = (cardRgb * cardAlpha + outCol.rgb * outCol.a * (1.0 - cardAlpha)) / max(0.0001, finalA);
    return float4(finalRgb, finalA);
}
)";

// Pass 3: Rounded-Rect Regional Blur Annotation (samples snapTex in VRAM)
static const char* HLSL_BLUR_ANN_PS = R"(
Texture2D<float4> texSnap : register(t0);
SamplerState linSmp : register(s0);

cbuffer BlurAnnCB : register(b0) {
    float4 outDims;   // x=W, y=H, z=scaleUnit, w=blurPx
    float4 boxRect;   // x, y, w, h (pixels)
    float4 radiusW;   // x=radiusPx, y=borderW, z=annAlpha, w=0
};

struct VSOut { float4 pos : SV_POSITION; float2 uv : TEXCOORD0; };

float sdRoundBox(float2 p, float2 b, float r) {
    float2 q = abs(p) - b + float2(r, r);
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

float4 mainPS(VSOut inp) : SV_TARGET {
    float W = outDims.x;
    float H = outDims.y;
    float2 px = inp.uv * float2(W, H);
    float2 center = boxRect.xy + boxRect.zw * 0.5;
    float2 halfExt = boxRect.zw * 0.5;
    float rad = min(radiusW.x, min(halfExt.x, halfExt.y));
    float dist = sdRoundBox(px - center, halfExt, rad);
    float alpha = saturate(0.5 - dist);
    if (alpha <= 0.001) discard;

    float blurPx = max(4.0, outDims.w);
    float2 stepUv = float2(blurPx / W, blurPx / H) * 0.35;
    float3 acc = texSnap.Sample(linSmp, inp.uv).rgb * 0.16;
    static const float2 dirs[12] = {
        float2(1,0), float2(-1,0), float2(0,1), float2(0,-1),
        float2(0.866,0.5), float2(-0.866,0.5), float2(0.866,-0.5), float2(-0.866,-0.5),
        float2(0.5,0.866), float2(-0.5,0.866), float2(0.5,-0.866), float2(-0.5,-0.866)
    };
    [unroll]
    for (int k = 0; k < 12; ++k) {
        acc += texSnap.Sample(linSmp, saturate(inp.uv + dirs[k] * stepUv)).rgb * 0.035;
        acc += texSnap.Sample(linSmp, saturate(inp.uv + dirs[k] * stepUv * 2.1)).rgb * 0.023;
        acc += texSnap.Sample(linSmp, saturate(inp.uv + dirs[k] * stepUv * 3.3)).rgb * 0.012;
    }

    // Subtle dark glass tint + border matching Compositor.ts
    float3 rgb = lerp(acc, float3(12.0, 14.0, 20.0) / 255.0, 0.14);
    float bw = radiusW.y;
    if (dist > -bw - 1.0) {
        float bMask = saturate(dist + bw + 1.0);
        rgb = lerp(rgb, float3(1.0, 1.0, 1.0), 0.16 * bMask);
    }
    float annAlpha = (radiusW.z > 0.0) ? saturate(radiusW.z) : 1.0;
    return float4(rgb, alpha * annAlpha);
}
)";

// Pass 4: Webcam Card (PiP / Split / Fullscreen) with analytical shadow, mirror, vignette & rim
static const char* HLSL_WEBCAM_PS = R"(
Texture2D<float>  texY    : register(t0);
Texture2D<float2> texUV   : register(t1);
Texture2D<float4> texRgba : register(t2);
SamplerState linSmp : register(s0);

cbuffer WebcamCB : register(b0) {
    float4 outDims;    // x=W, y=H, z=scaleUnit, w=isRgba(0/1)
    float4 boxRect;    // x=bx, y=by, z=boxW, w=boxH
    float4 srcParams;  // x=srcAspect, y=uvMaxX, z=uvMaxY, w=useBt601(0/1)
    float4 style0;     // x=radiusPx, y=mirror(0/1), z=shadow(0..1), w=bgBlurVig(0/1)
    float4 borderCol;  // rgba
    float4 borderW;    // x=borderWidthPx, y=drawShadow(0/1), z=0, w=0
};

struct VSOut { float4 pos : SV_POSITION; float2 uv : TEXCOORD0; };

float sdRoundBox(float2 p, float2 b, float r) {
    float2 q = abs(p) - b + float2(r, r);
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

float3 decodeNv12(float yVal, float2 uvVal, bool bt601) {
    float Y = (yVal - (16.0 / 255.0)) * (255.0 / 219.0);
    float Cb = (uvVal.x - (128.0 / 255.0)) * (255.0 / 224.0);
    float Cr = (uvVal.y - (128.0 / 255.0)) * (255.0 / 224.0);
    float3 rgb;
    if (bt601) {
        rgb.r = Y + 1.402 * Cr;
        rgb.g = Y - 0.344136 * Cb - 0.714136 * Cr;
        rgb.b = Y + 1.772 * Cb;
    } else {
        rgb.r = Y + 1.5748 * Cr;
        rgb.g = Y - 0.187324 * Cb - 0.468124 * Cr;
        rgb.b = Y + 1.8556 * Cb;
    }
    return saturate(rgb);
}

float4 mainPS(VSOut inp) : SV_TARGET {
    float W = outDims.x;
    float H = outDims.y;
    float scaleUnit = outDims.z;
    float2 px = inp.uv * float2(W, H);

    float2 center = boxRect.xy + boxRect.zw * 0.5;
    float2 halfExt = boxRect.zw * 0.5;
    float rad = min(style0.x, min(halfExt.x, halfExt.y));
    float dist = sdRoundBox(px - center, halfExt, rad);

    float4 sh = float4(0, 0, 0, 0);
    if (borderW.y > 0.5 && style0.z > 0.01 && dist > -2.0) {
        float2 sOff = float2(0.0, 12.0 * scaleUnit);
        float sDist = sdRoundBox(px - sOff - center, halfExt, rad);
        float sBlur = max(1.0, 32.0 * scaleUnit);
        float t = saturate(0.5 - sDist / (sBlur * 1.15));
        sh = float4(0, 0, 0, t * t * (3.0 - 2.0 * t) * 0.65 * style0.z);
    }

    float bw = borderW.x;
    float outerAlpha = saturate(0.5 - (dist - bw * 0.5));
    if (outerAlpha <= 0.001) return sh;

    // Cover-fit UV inside boxRect
    float2 localUv = (px - boxRect.xy) / max(float2(1.0, 1.0), boxRect.zw);
    if (style0.y > 0.5) localUv.x = 1.0 - localUv.x;

    float dstAspect = boxRect.z / max(1.0, boxRect.w);
    float srcAspect = max(0.01, srcParams.x);
    float2 vuv = localUv;
    if (srcAspect > dstAspect) {
        float s = dstAspect / srcAspect;
        vuv.x = (vuv.x - 0.5) * s + 0.5;
    } else {
        float s = srcAspect / dstAspect;
        vuv.y = (vuv.y - 0.5) * s + 0.5;
    }
    float2 suv = saturate(vuv) * srcParams.yz;

    float3 rgb;
    if (outDims.w > 0.5) {
        rgb = texRgba.Sample(linSmp, suv).rgb;
    } else {
        rgb = decodeNv12(texY.Sample(linSmp, suv), texUV.Sample(linSmp, suv), srcParams.w > 0.5);
    }

    // Optional soft edge vignette (webcam.backgroundBlur)
    if (style0.w > 0.5) {
        float minSide = min(boxRect.z, boxRect.w);
        float maxSide = max(boxRect.z, boxRect.w);
        float dPx = length(px - center);
        float vt = saturate((dPx - minSide * 0.25) / max(1.0, maxSide * 0.58 - minSide * 0.25));
        rgb = lerp(rgb, float3(9.0, 10.0, 14.0) / 255.0, vt * 0.52);
    }

    float innerAlpha = saturate(0.5 - dist);
    float4 card = float4(rgb, innerAlpha);

    // Crisp rim stroke
    if (bw > 0.5 && borderCol.a > 0.01) {
        float rimDist = abs(dist);
        float rimA = saturate(0.5 - (rimDist - bw * 0.5)) * borderCol.a;
        float outA = rimA + card.a * (1.0 - rimA);
        float3 outRgb = (borderCol.rgb * rimA + card.rgb * card.a * (1.0 - rimA)) / max(0.0001, outA);
        card = float4(outRgb, outA);
    }

    float finalA = card.a + sh.a * (1.0 - card.a);
    float3 finalRgb = (card.rgb * card.a + sh.rgb * sh.a * (1.0 - card.a)) / max(0.0001, finalA);
    return float4(finalRgb, finalA);
}
)";

// ── Constant Buffer Structs ───────────────────────────────────────────────────

struct alignas(16) BgCB {
    float dimsAndMode[4];
    float solidAndAng[4];
    float stop0[4];
    float stop1[4];
    float stop2[4];
    float orbCount[4];
    float orbPosR[6][4];
    float orbColor[6][4];
};

struct alignas(16) ScreenCardCB {
    float outDims[4];
    float cam0[4];
    float cam1[4];
    float frameRect[4];
    float videoRect[4];
    float style0[4];
};

struct alignas(16) BlurAnnCB {
    float outDims[4];
    float boxRect[4];
    float radiusW[4];
};

struct alignas(16) WebcamCB {
    float outDims[4];
    float boxRect[4];
    float srcParams[4];
    float style0[4];
    float borderCol[4];
    float borderW[4];
};

// ── Zero-Copy D3D11VA/NVDEC Video Decoder with FFmpeg RGBA Pipe Fallback ──────

class VideoStreamDecoder {
public:
    MediaStreamSpec spec;
    ComPtr<IMFSourceReader> reader;
    ComPtr<ID3D11Texture2D> gpuNv12;
    ComPtr<ID3D11ShaderResourceView> srvY;
    ComPtr<ID3D11ShaderResourceView> srvUV;
    ComPtr<ID3D11Texture2D> gpuRgba;
    ComPtr<ID3D11ShaderResourceView> srvRgba;

    UINT srcW = 0, srcH = 0;
    UINT texW = 0, texH = 0;
    LONGLONG lastPts100ns = -1;
    bool eof = false;
    bool opened = false;
    bool isRgbaStream = false;
    bool detectedBt601 = false;

    // FFmpeg RGBA pipe fallback (for .webm webcam or non-MF codecs)
    HANDLE hPipeRead = nullptr;
    HANDLE hProc = nullptr;
    std::vector<uint8_t> ffFrameBuf;
    int ffCurrentIdx = -1;
    double ffPipeStartMs = 0.0;
    double ffStreamFps = 30.0;
    std::string cachedFfmpegPath;

    ~VideoStreamDecoder() { close(); }

    static bool readExactPipe(HANDLE h, uint8_t* dst, size_t n) {
        size_t got = 0;
        while (got < n) {
            DWORD r = 0;
            if (!ReadFile(h, dst + got, (DWORD)std::min<size_t>(n - got, 1 << 20), &r, nullptr) || r == 0) {
                return false;
            }
            got += r;
        }
        return true;
    }

    void closePipeOnly() {
        if (hPipeRead) { CloseHandle(hPipeRead); hPipeRead = nullptr; }
        if (hProc) {
            TerminateProcess(hProc, 0);
            WaitForSingleObject(hProc, 500);
            CloseHandle(hProc);
            hProc = nullptr;
        }
        ffCurrentIdx = -1;
        eof = false;
    }

    bool openFfmpegRgbaAt(ID3D11Device* dev, const std::string& ffmpegPath, double startMs) {
        closePipeOnly();
        if (ffmpegPath.empty() || spec.filePath.empty()) return false;
        cachedFfmpegPath = ffmpegPath;

        UINT w = (UINT)std::max(2, spec.srcW & ~1);
        UINT h = (UINT)std::max(2, spec.srcH & ~1);
        double sFps = std::clamp(spec.srcFps, 1.0, 120.0);

        SECURITY_ATTRIBUTES sa = {};
        sa.nLength = sizeof(sa);
        sa.bInheritHandle = TRUE;
        HANDLE hReadTmp = nullptr, hWrite = nullptr;
        if (!CreatePipe(&hReadTmp, &hWrite, &sa, 4 * 1024 * 1024)) return false;
        SetHandleInformation(hReadTmp, HANDLE_FLAG_INHERIT, 0);
        HANDLE hNul = CreateFileW(L"NUL", GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, &sa, OPEN_EXISTING, 0, nullptr);

        std::wstring seekArg;
        if (startMs > 40.0) {
            wchar_t sb[64];
            swprintf_s(sb, L" -ss %.4f", startMs / 1000.0);
            seekArg = sb;
        }
        wchar_t fpsBuf[64];
        swprintf_s(fpsBuf, L"%.4f", sFps);

        std::wstring cmd = L"\"" + utf8ToWide(ffmpegPath) +
            L"\" -hide_banner -loglevel error" + seekArg +
            L" -i \"" + utf8ToWide(spec.filePath) + L"\" -vsync cfr -r " + std::wstring(fpsBuf) +
            L" -vf scale=" + std::to_wstring(w) + L":" + std::to_wstring(h) +
            L" -f rawvideo -pix_fmt rgba -";

        STARTUPINFOW si = {};
        si.cb = sizeof(si);
        si.dwFlags = STARTF_USESTDHANDLES;
        si.hStdOutput = hWrite;
        si.hStdError = hNul ? hNul : hWrite;
        PROCESS_INFORMATION pi = {};
        std::vector<wchar_t> cmdBuf(cmd.begin(), cmd.end());
        cmdBuf.push_back(L'\0');

        BOOL ok = CreateProcessW(nullptr, cmdBuf.data(), nullptr, nullptr, TRUE, CREATE_NO_WINDOW, nullptr, nullptr, &si, &pi);
        CloseHandle(hWrite);
        if (hNul) CloseHandle(hNul);
        if (!ok) {
            CloseHandle(hReadTmp);
            return false;
        }
        CloseHandle(pi.hThread);
        hProc = pi.hProcess;
        hPipeRead = hReadTmp;

        if (!gpuRgba || texW != w || texH != h) {
            srvRgba.Reset();
            gpuRgba.Reset();
            D3D11_TEXTURE2D_DESC td = {};
            td.Width = w;
            td.Height = h;
            td.MipLevels = 1;
            td.ArraySize = 1;
            td.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
            td.SampleDesc.Count = 1;
            td.Usage = D3D11_USAGE_DEFAULT;
            td.BindFlags = D3D11_BIND_SHADER_RESOURCE;
            if (FAILED(dev->CreateTexture2D(&td, nullptr, &gpuRgba)) ||
                FAILED(dev->CreateShaderResourceView(gpuRgba.Get(), nullptr, &srvRgba))) {
                close();
                return false;
            }
        }

        ffFrameBuf.resize((size_t)w * (size_t)h * 4);
        srcW = texW = w;
        srcH = texH = h;
        ffPipeStartMs = std::max(0.0, startMs);
        ffStreamFps = sFps;
        ffCurrentIdx = -1;
        isRgbaStream = true;
        opened = true;
        eof = false;
        return true;
    }

    void updateVisibleSize(IMFMediaType* mt) {
        if (!mt) return;
        UINT32 matrix = 0;
        if (SUCCEEDED(mt->GetUINT32(MF_MT_YUV_MATRIX, &matrix))) {
            detectedBt601 = (matrix == MFVideoTransferMatrix_BT601);
        }
        MFVideoArea area = {};
        UINT32 cb = 0;
        if (SUCCEEDED(mt->GetBlob(MF_MT_MINIMUM_DISPLAY_APERTURE, (UINT8*)&area, sizeof(area), &cb)) &&
            cb == sizeof(area) && area.Area.cx > 0 && area.Area.cy > 0) {
            srcW = (UINT)area.Area.cx;
            srcH = (UINT)area.Area.cy;
            return;
        }
        if (SUCCEEDED(mt->GetBlob(MF_MT_GEOMETRIC_APERTURE, (UINT8*)&area, sizeof(area), &cb)) &&
            cb == sizeof(area) && area.Area.cx > 0 && area.Area.cy > 0) {
            srcW = (UINT)area.Area.cx;
            srcH = (UINT)area.Area.cy;
            return;
        }
        UINT nw = 0, nh = 0;
        if (SUCCEEDED(MFGetAttributeSize(mt, MF_MT_FRAME_SIZE, &nw, &nh)) && nw > 0 && nh > 0) {
            srcW = nw;
            srcH = nh;
        }
    }

    bool open(ID3D11Device* dev, IMFDXGIDeviceManager* dxgiMgr, const std::string& ffmpegPath, double initialSrcMs) {
        if (opened) return true;
        cachedFfmpegPath = ffmpegPath;
        detectedBt601 = spec.useBt601;

        if (spec.forceFfmpegPipe) {
            return openFfmpegRgbaAt(dev, ffmpegPath, initialSrcMs);
        }

        ComPtr<IMFAttributes> attrs;
        if (FAILED(MFCreateAttributes(&attrs, 4))) {
            return openFfmpegRgbaAt(dev, ffmpegPath, initialSrcMs);
        }
        attrs->SetUnknown(MF_SOURCE_READER_D3D_MANAGER, dxgiMgr);
        attrs->SetUINT32(MF_READWRITE_ENABLE_HARDWARE_TRANSFORMS, TRUE);
        attrs->SetUINT32(MF_SOURCE_READER_DISABLE_DXVA, FALSE);

        std::wstring wpath = utf8ToWide(spec.filePath);
        if (FAILED(MFCreateSourceReaderFromURL(wpath.c_str(), attrs.Get(), &reader))) {
            return openFfmpegRgbaAt(dev, ffmpegPath, initialSrcMs);
        }
        reader->SetStreamSelection(MF_SOURCE_READER_ALL_STREAMS, FALSE);
        reader->SetStreamSelection(MF_SOURCE_READER_FIRST_VIDEO_STREAM, TRUE);

        ComPtr<IMFMediaType> outType;
        MFCreateMediaType(&outType);
        outType->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video);
        outType->SetGUID(MF_MT_SUBTYPE, MFVideoFormat_NV12);
        if (FAILED(reader->SetCurrentMediaType(MF_SOURCE_READER_FIRST_VIDEO_STREAM, nullptr, outType.Get()))) {
            reader.Reset();
            return openFfmpegRgbaAt(dev, ffmpegPath, initialSrcMs);
        }

        ComPtr<IMFMediaType> curType;
        if (SUCCEEDED(reader->GetCurrentMediaType(MF_SOURCE_READER_FIRST_VIDEO_STREAM, &curType))) {
            updateVisibleSize(curType.Get());
        }
        if (srcW == 0 || srcH == 0) {
            srcW = (UINT)std::max(2, spec.srcW);
            srcH = (UINT)std::max(2, spec.srcH);
        }

        if (initialSrcMs > 50.0) {
            seekMf(initialSrcMs);
        }

        opened = true;
        eof = false;
        lastPts100ns = -1;
        return true;
    }

    void seekMf(double targetMs) {
        if (!reader) return;
        PROPVARIANT var;
        PropVariantInit(&var);
        var.vt = VT_I8;
        var.hVal.QuadPart = (LONGLONG)(std::max(0.0, targetMs) * 10000.0);
        reader->SetCurrentPosition(GUID_NULL, var);
        PropVariantClear(&var);
        lastPts100ns = -1;
        eof = false;
    }

    void close() {
        closePipeOnly();
        ffFrameBuf.clear();
        isRgbaStream = false;
        srvY.Reset();
        srvUV.Reset();
        gpuNv12.Reset();
        srvRgba.Reset();
        gpuRgba.Reset();
        reader.Reset();
        opened = false;
        eof = false;
        lastPts100ns = -1;
    }

    bool ensureNv12CopyTarget(ID3D11Device* dev, UINT w, UINT h) {
        if (gpuNv12 && texW == w && texH == h) return true;
        srvY.Reset();
        srvUV.Reset();
        gpuNv12.Reset();

        D3D11_TEXTURE2D_DESC td = {};
        td.Width = w;
        td.Height = h;
        td.MipLevels = 1;
        td.ArraySize = 1;
        td.Format = DXGI_FORMAT_NV12;
        td.SampleDesc.Count = 1;
        td.Usage = D3D11_USAGE_DEFAULT;
        td.BindFlags = D3D11_BIND_SHADER_RESOURCE;
        if (FAILED(dev->CreateTexture2D(&td, nullptr, &gpuNv12))) return false;

        D3D11_SHADER_RESOURCE_VIEW_DESC yDesc = {};
        yDesc.Format = DXGI_FORMAT_R8_UNORM;
        yDesc.ViewDimension = D3D11_SRV_DIMENSION_TEXTURE2D;
        yDesc.Texture2D.MipLevels = 1;
        if (FAILED(dev->CreateShaderResourceView(gpuNv12.Get(), &yDesc, &srvY))) return false;

        D3D11_SHADER_RESOURCE_VIEW_DESC uvDesc = {};
        uvDesc.Format = DXGI_FORMAT_R8G8_UNORM;
        uvDesc.ViewDimension = D3D11_SRV_DIMENSION_TEXTURE2D;
        uvDesc.Texture2D.MipLevels = 1;
        if (FAILED(dev->CreateShaderResourceView(gpuNv12.Get(), &uvDesc, &srvUV))) return false;

        texW = w;
        texH = h;
        return true;
    }

    bool advanceTo(ID3D11Device* dev, ID3D11DeviceContext* ctx, double targetSrcMs) {
        if (isRgbaStream) {
            if (!opened || !gpuRgba || !srvRgba) return false;
            // Handle backward clip reorder or huge trimmed skip by reopening pipe cleanly
            double curStreamMs = ffPipeStartMs + (std::max(0, ffCurrentIdx) * 1000.0 / ffStreamFps);
            if (ffCurrentIdx >= 0 && (targetSrcMs + 80.0 < curStreamMs || targetSrcMs - curStreamMs > 3000.0)) {
                if (!openFfmpegRgbaAt(dev, cachedFfmpegPath, targetSrcMs)) return false;
            }
            int targetIdx = std::max(0, (int)std::floor(std::max(0.0, targetSrcMs - ffPipeStartMs) * ffStreamFps / 1000.0 + 1e-4));
            bool uploaded = false;
            while (!eof && hPipeRead && ffCurrentIdx < targetIdx) {
                if (!readExactPipe(hPipeRead, ffFrameBuf.data(), ffFrameBuf.size())) {
                    eof = true;
                    break;
                }
                ffCurrentIdx++;
                uploaded = true;
            }
            if (uploaded && gpuRgba) {
                ctx->UpdateSubresource(gpuRgba.Get(), 0, nullptr, ffFrameBuf.data(), srcW * 4, 0);
            }
            return srvRgba != nullptr && ffCurrentIdx >= 0;
        }

        if (!opened || !reader) return false;
        LONGLONG target100ns = (LONGLONG)(std::max(0.0, targetSrcMs) * 10000.0);

        // Handle backward jump (reordered clips) or huge forward jump (> 2.5s trim cut)
        if (lastPts100ns >= 0) {
            if (target100ns + 200000 < lastPts100ns || target100ns - lastPts100ns > 25000000) {
                seekMf(targetSrcMs);
            }
        }

        while (!eof && (lastPts100ns < 0 || lastPts100ns + 80000 < target100ns)) {
            DWORD flags = 0;
            LONGLONG pts = 0;
            ComPtr<IMFSample> sample;
            HRESULT hr = reader->ReadSample(MF_SOURCE_READER_FIRST_VIDEO_STREAM, 0, nullptr, &flags, &pts, &sample);
            if (FAILED(hr) || (flags & MF_SOURCE_READERF_ENDOFSTREAM)) {
                eof = true;
                break;
            }
            if (flags & MF_SOURCE_READERF_CURRENTMEDIATYPECHANGED) {
                ComPtr<IMFMediaType> curType;
                if (SUCCEEDED(reader->GetCurrentMediaType(MF_SOURCE_READER_FIRST_VIDEO_STREAM, &curType))) {
                    updateVisibleSize(curType.Get());
                }
            }
            if (!sample) continue;

            ComPtr<IMFMediaBuffer> buf;
            if (FAILED(sample->GetBufferByIndex(0, &buf)) || !buf) continue;

            ComPtr<IMFDXGIBuffer> dxgiBuf;
            if (SUCCEEDED(buf.As(&dxgiBuf))) {
                ComPtr<ID3D11Texture2D> decTex;
                UINT subIdx = 0;
                if (SUCCEEDED(dxgiBuf->GetResource(IID_PPV_ARGS(&decTex))) &&
                    SUCCEEDED(dxgiBuf->GetSubresourceIndex(&subIdx)) && decTex) {
                    D3D11_TEXTURE2D_DESC d = {};
                    decTex->GetDesc(&d);
                    if (ensureNv12CopyTarget(dev, d.Width, d.Height)) {
                        ctx->CopySubresourceRegion(gpuNv12.Get(), 0, 0, 0, 0, decTex.Get(), subIdx, nullptr);
                        lastPts100ns = pts;
                    }
                }
            } else {
                BYTE* ptr = nullptr;
                DWORD maxLen = 0, curLen = 0;
                if (SUCCEEDED(buf->Lock(&ptr, &maxLen, &curLen)) && ptr) {
                    if (ensureNv12CopyTarget(dev, srcW, srcH)) {
                        ctx->UpdateSubresource(gpuNv12.Get(), 0, nullptr, ptr, srcW, 0);
                        lastPts100ns = pts;
                    }
                    buf->Unlock();
                }
            }
        }
        return gpuNv12 != nullptr;
    }
};

// ── Helper: WIC GPU Image Loader for custom background images ─────────────────

static bool loadWicImageTexture(
    ID3D11Device* dev,
    IWICImagingFactory* wic,
    const std::string& filePath,
    ComPtr<ID3D11Texture2D>& outTex,
    ComPtr<ID3D11ShaderResourceView>& outSrv,
    UINT& outW,
    UINT& outH
) {
    if (!wic || filePath.empty()) return false;
    std::wstring wpath = utf8ToWide(filePath);
    ComPtr<IWICBitmapDecoder> dec;
    if (FAILED(wic->CreateDecoderFromFilename(wpath.c_str(), nullptr, GENERIC_READ, WICDecodeMetadataCacheOnDemand, &dec))) {
        return false;
    }
    ComPtr<IWICBitmapFrameDecode> frame;
    if (FAILED(dec->GetFrame(0, &frame))) return false;
    ComPtr<IWICFormatConverter> conv;
    if (FAILED(wic->CreateFormatConverter(&conv))) return false;
    if (FAILED(conv->Initialize(frame.Get(), GUID_WICPixelFormat32bppRGBA, WICBitmapDitherTypeNone, nullptr, 0.0, WICBitmapPaletteTypeCustom))) {
        return false;
    }
    UINT w = 0, h = 0;
    conv->GetSize(&w, &h);
    if (w == 0 || h == 0) return false;
    std::vector<uint8_t> pixels((size_t)w * h * 4);
    if (FAILED(conv->CopyPixels(nullptr, w * 4, (UINT)pixels.size(), pixels.data()))) return false;

    D3D11_TEXTURE2D_DESC td = {};
    td.Width = w;
    td.Height = h;
    td.MipLevels = 1;
    td.ArraySize = 1;
    td.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
    td.SampleDesc.Count = 1;
    td.Usage = D3D11_USAGE_IMMUTABLE;
    td.BindFlags = D3D11_BIND_SHADER_RESOURCE;
    D3D11_SUBRESOURCE_DATA init = {};
    init.pSysMem = pixels.data();
    init.SysMemPitch = w * 4;
    if (FAILED(dev->CreateTexture2D(&td, &init, &outTex))) return false;
    if (FAILED(dev->CreateShaderResourceView(outTex.Get(), nullptr, &outSrv))) return false;
    outW = w;
    outH = h;
    return true;
}

static bool compileShader(const char* src, const char* entry, const char* target, ComPtr<ID3DBlob>& outBlob) {
    ComPtr<ID3DBlob> err;
    HRESULT hr = D3DCompile(src, strlen(src), nullptr, nullptr, nullptr, entry, target, D3DCOMPILE_OPTIMIZATION_LEVEL3, 0, &outBlob, &err);
    if (FAILED(hr)) {
        if (err) fprintf(stderr, "HLSL compile error (%s): %s\n", entry, (const char*)err->GetBufferPointer());
        return false;
    }
    return true;
}

static ULONG getRefCount(IUnknown* p) {
    if (!p) return 0;
    p->AddRef();
    return p->Release();
}

static float getDeviceChromeHeight(int deviceFrame, float scaleUnit) {
    if (deviceFrame == 1) return std::round(34.0f * scaleUnit);
    if (deviceFrame == 2) return std::round(42.0f * scaleUnit);
    if (deviceFrame == 3) return std::round(12.0f * scaleUnit);
    if (deviceFrame == 4) return std::round(28.0f * scaleUnit);
    return 0.0f;
}

// ── Direct2D Drawing Helpers (Exact Compositor.ts Visual Parity) ──────────────

static void drawD2DTextInRect(
    ID2D1DeviceContext* d2d,
    IDWriteFactory* dw,
    const std::wstring& txt,
    IDWriteTextFormat* tf,
    const D2D1_RECT_F& rect,
    ID2D1Brush* brush
) {
    if (!d2d || !dw || !tf || !brush || txt.empty()) return;
    float w = std::max(1.0f, rect.right - rect.left);
    float h = std::max(1.0f, rect.bottom - rect.top);
    ComPtr<IDWriteTextLayout> tl;
    if (SUCCEEDED(dw->CreateTextLayout(txt.c_str(), (UINT32)txt.size(), tf, w, h, &tl)) && tl) {
        d2d->DrawTextLayout(D2D1::Point2F(rect.left, rect.top), tl.Get(), brush);
    }
}

static void drawD2DDeviceChrome(
    ID2D1DeviceContext* d2d,
    IDWriteFactory* dw,
    ID2D1SolidColorBrush* brush,
    int deviceFrame,
    float x, float y, float w, float h, float chromeH, float radius,
    const std::string& title,
    float scaleUnit
) {
    if (deviceFrame == 0) return;

    if (deviceFrame == 1 || deviceFrame == 2) {
        // Top bar fill
        brush->SetColor(deviceFrame == 1
            ? D2D1::ColorF(20.0f / 255.0f, 23.0f / 255.0f, 32.0f / 255.0f, 1.0f)
            : D2D1::ColorF(17.0f / 255.0f, 20.0f / 255.0f, 28.0f / 255.0f, 1.0f));
        d2d->FillRectangle(D2D1::RectF(x, y, x + w, y + chromeH), brush);

        // Divider
        brush->SetColor(D2D1::ColorF(1, 1, 1, 0.08f));
        d2d->FillRectangle(D2D1::RectF(x, y + chromeH - 1.0f, x + w, y + chromeH), brush);

        // Traffic lights
        float dotR = 5.5f * scaleUnit;
        float dotY = y + chromeH * 0.5f;
        const D2D1_COLOR_F dotCols[3] = {
            D2D1::ColorF(239.0f / 255.0f, 68.0f / 255.0f, 68.0f / 255.0f, 1.0f),
            D2D1::ColorF(245.0f / 255.0f, 197.0f / 255.0f, 24.0f / 255.0f, 1.0f),
            D2D1::ColorF(34.0f / 255.0f, 197.0f / 255.0f, 94.0f / 255.0f, 1.0f)
        };
        for (int i = 0; i < 3; ++i) {
            brush->SetColor(dotCols[i]);
            d2d->FillEllipse(D2D1::Ellipse(D2D1::Point2F(x + (18.0f + i * 18.0f) * scaleUnit, dotY), dotR, dotR), brush);
        }

        if (deviceFrame == 2) {
            float pillW = std::min(w * 0.44f, 380.0f * scaleUnit);
            float pillH = chromeH * 0.56f;
            float pillX = x + (w - pillW) * 0.5f;
            float pillY = y + (chromeH - pillH) * 0.5f;
            D2D1_ROUNDED_RECT rr = D2D1::RoundedRect(D2D1::RectF(pillX, pillY, pillX + pillW, pillY + pillH), pillH * 0.5f, pillH * 0.5f);
            brush->SetColor(D2D1::ColorF(1, 1, 1, 0.06f));
            d2d->FillRoundedRectangle(rr, brush);
            brush->SetColor(D2D1::ColorF(1, 1, 1, 0.08f));
            d2d->DrawRoundedRectangle(rr, brush, 1.0f);
        }

        if (dw) {
            std::wstring wTitle = utf8ToWide(title.empty() ? (deviceFrame == 2 ? "recordme.app" : "Recordme Studio") : title);
            ComPtr<IDWriteTextFormat> tf;
            float fs = std::max(10.0f, std::round(12.0f * scaleUnit));
            if (SUCCEEDED(dw->CreateTextFormat(L"Segoe UI", nullptr,
                deviceFrame == 2 ? DWRITE_FONT_WEIGHT_MEDIUM : DWRITE_FONT_WEIGHT_SEMI_BOLD,
                DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_STRETCH_NORMAL, fs, L"en-us", &tf)) && tf) {
                tf->SetTextAlignment(DWRITE_TEXT_ALIGNMENT_CENTER);
                tf->SetParagraphAlignment(DWRITE_PARAGRAPH_ALIGNMENT_CENTER);
                brush->SetColor(D2D1::ColorF(248.0f / 255.0f, 250.0f / 255.0f, 252.0f / 255.0f, deviceFrame == 2 ? 0.68f : 0.58f));
                drawD2DTextInRect(d2d, dw, wTitle, tf.Get(),
                    D2D1::RectF(x, y, x + w, y + chromeH), brush);
            }
        }
    } else if (deviceFrame == 3) {
        D2D1_ROUNDED_RECT rr = D2D1::RoundedRect(D2D1::RectF(x, y, x + w, y + h), radius, radius);
        brush->SetColor(D2D1::ColorF(245.0f / 255.0f, 197.0f / 255.0f, 24.0f / 255.0f, 0.35f));
        d2d->DrawRoundedRectangle(rr, brush, std::max(2.0f, 3.0f * scaleUnit));
    } else if (deviceFrame == 4) {
        brush->SetColor(D2D1::ColorF(11.0f / 255.0f, 13.0f / 255.0f, 19.0f / 255.0f, 1.0f));
        d2d->FillRectangle(D2D1::RectF(x, y, x + w, y + chromeH), brush);
        float pillW = 76.0f * scaleUnit;
        float pillH = 14.0f * scaleUnit;
        float px = x + (w - pillW) * 0.5f;
        float py = y + (chromeH - pillH) * 0.5f;
        brush->SetColor(D2D1::ColorF(30.0f / 255.0f, 34.0f / 255.0f, 46.0f / 255.0f, 1.0f));
        d2d->FillRoundedRectangle(D2D1::RoundedRect(D2D1::RectF(px, py, px + pillW, py + pillH), pillH * 0.5f, pillH * 0.5f), brush);
    }
}

static void drawD2DCursor(
    ID2D1DeviceContext* d2d,
    ID2D1Factory1* d2dFactory,
    ID2D1SolidColorBrush* brush,
    ID2D1PathGeometry* arrowGeom,
    ID2D1StrokeStyle* roundJoinStroke,
    float x, float y,
    int style,
    float scale,
    float swayRad,
    float clickCompression,
    float alpha,
    bool spotlightHalo,
    float canvasW, float canvasH
) {
    if (alpha <= 0.01f) return;

    D2D1_MATRIX_3X2_F saved;
    d2d->GetTransform(&saved);

    if (spotlightHalo) {
        float rad = std::max(canvasW, canvasH) * 0.11f * scale;
        D2D1_GRADIENT_STOP stops[3] = {
            { 0.0f, D2D1::ColorF(245.0f / 255.0f, 197.0f / 255.0f, 24.0f / 255.0f, 0.24f * alpha) },
            { 0.65f, D2D1::ColorF(245.0f / 255.0f, 197.0f / 255.0f, 24.0f / 255.0f, 0.08f * alpha) },
            { 1.0f, D2D1::ColorF(245.0f / 255.0f, 197.0f / 255.0f, 24.0f / 255.0f, 0.0f) }
        };
        ComPtr<ID2D1GradientStopCollection> gsc;
        ComPtr<ID2D1RadialGradientBrush> rgb;
        if (SUCCEEDED(d2d->CreateGradientStopCollection(stops, 3, &gsc)) &&
            SUCCEEDED(d2d->CreateRadialGradientBrush(D2D1::RadialGradientBrushProperties(D2D1::Point2F(x, y), D2D1::Point2F(0, 0), rad, rad), gsc.Get(), &rgb))) {
            d2d->FillEllipse(D2D1::Ellipse(D2D1::Point2F(x, y), rad, rad), rgb.Get());
        }
    }

    float s = scale * (1.0f - clickCompression * 0.18f);
    float deg = swayRad * (180.0f / kPi);
    D2D1_MATRIX_3X2_F local =
        D2D1::Matrix3x2F::Scale(s, s) *
        D2D1::Matrix3x2F::Rotation(deg) *
        D2D1::Matrix3x2F::Translation(x, y);
    d2d->SetTransform(local * saved);

    if (style == 3) { // minimal-dot
        brush->SetColor(D2D1::ColorF(0, 0, 0, 0.35f * alpha));
        d2d->FillEllipse(D2D1::Ellipse(D2D1::Point2F(0, 3.0f), 11.5f, 11.5f), brush);
        brush->SetColor(D2D1::ColorF(245.0f / 255.0f, 197.0f / 255.0f, 24.0f / 255.0f, alpha));
        d2d->FillEllipse(D2D1::Ellipse(D2D1::Point2F(0, 0), 11.0f, 11.0f), brush);
        brush->SetColor(D2D1::ColorF(9.0f / 255.0f, 10.0f / 255.0f, 14.0f / 255.0f, alpha));
        d2d->DrawEllipse(D2D1::Ellipse(D2D1::Point2F(0, 0), 11.0f, 11.0f), brush, 2.5f);
    } else if (style == 4) { // glass-halo
        brush->SetColor(D2D1::ColorF(248.0f / 255.0f, 250.0f / 255.0f, 252.0f / 255.0f, 0.22f * alpha));
        d2d->FillEllipse(D2D1::Ellipse(D2D1::Point2F(0, 0), 15.0f, 15.0f), brush);
        brush->SetColor(D2D1::ColorF(248.0f / 255.0f, 250.0f / 255.0f, 252.0f / 255.0f, alpha));
        d2d->DrawEllipse(D2D1::Ellipse(D2D1::Point2F(0, 0), 15.0f, 15.0f), brush, 2.5f);
        brush->SetColor(D2D1::ColorF(245.0f / 255.0f, 197.0f / 255.0f, 24.0f / 255.0f, alpha));
        d2d->FillEllipse(D2D1::Ellipse(D2D1::Point2F(0, 0), 4.0f, 4.0f), brush);
    } else if (style == 5) { // precision-cross
        brush->SetColor(D2D1::ColorF(245.0f / 255.0f, 197.0f / 255.0f, 24.0f / 255.0f, alpha));
        d2d->DrawLine(D2D1::Point2F(-12, 0), D2D1::Point2F(-4, 0), brush, 2.5f, roundJoinStroke);
        d2d->DrawLine(D2D1::Point2F(4, 0), D2D1::Point2F(12, 0), brush, 2.5f, roundJoinStroke);
        d2d->DrawLine(D2D1::Point2F(0, -12), D2D1::Point2F(0, -4), brush, 2.5f, roundJoinStroke);
        d2d->DrawLine(D2D1::Point2F(0, 4), D2D1::Point2F(0, 12), brush, 2.5f, roundJoinStroke);
        brush->SetColor(D2D1::ColorF(1, 1, 1, alpha));
        d2d->FillEllipse(D2D1::Ellipse(D2D1::Point2F(0, 0), 2.5f, 2.5f), brush);
    } else if (arrowGeom) {
        // Soft drop shadow
        D2D1_MATRIX_3X2_F shMat = D2D1::Matrix3x2F::Translation(0.0f, 3.5f) * local * saved;
        d2d->SetTransform(shMat);
        brush->SetColor(D2D1::ColorF(0, 0, 0, 0.38f * alpha));
        d2d->FillGeometry(arrowGeom, brush);
        d2d->SetTransform(local * saved);

        D2D1_COLOR_F fillCol = (style == 2)
            ? D2D1::ColorF(245.0f / 255.0f, 197.0f / 255.0f, 24.0f / 255.0f, alpha)
            : (style == 1)
                ? D2D1::ColorF(248.0f / 255.0f, 250.0f / 255.0f, 252.0f / 255.0f, alpha)
                : D2D1::ColorF(12.0f / 255.0f, 14.0f / 255.0f, 20.0f / 255.0f, alpha);
        D2D1_COLOR_F strokeCol = (style == 0)
            ? D2D1::ColorF(245.0f / 255.0f, 197.0f / 255.0f, 24.0f / 255.0f, alpha)
            : D2D1::ColorF(9.0f / 255.0f, 10.0f / 255.0f, 14.0f / 255.0f, alpha);

        brush->SetColor(fillCol);
        d2d->FillGeometry(arrowGeom, brush);
        brush->SetColor(strokeCol);
        d2d->DrawGeometry(arrowGeom, brush, 2.1f, roundJoinStroke);
    }

    (void)d2dFactory;
    d2d->SetTransform(saved);
}

static void drawD2DKeystrokeHud(
    ID2D1DeviceContext* d2d,
    IDWriteFactory* dw,
    ID2D1SolidColorBrush* brush,
    const RenderJob& job,
    double sourceMs,
    float scaleUnit
) {
    if (job.keyMode == 0 || job.keys.empty() || !dw) return;
    const KeySpec* active = nullptr;
    for (const auto& k : job.keys) {
        if (sourceMs >= k.tMs && sourceMs <= k.tMs + job.keyDurationMs) {
            if (job.keyMode == 1 && !k.isShortcut) continue;
            active = &k;
        }
    }
    if (!active) return;

    double age = sourceMs - active->tMs;
    float fadeIn = (float)std::min(1.0, age / 140.0);
    float fadeOut = (float)std::min(1.0, (job.keyDurationMs - age) / 260.0);
    float alpha = std::clamp(std::min(fadeIn, fadeOut), 0.0f, 1.0f);
    if (alpha <= 0.01f) return;

    // Split combo on " + "
    std::vector<std::string> tokens;
    size_t pos = 0;
    while (pos <= active->combo.size()) {
        size_t found = active->combo.find(" + ", pos);
        if (found == std::string::npos) {
            tokens.push_back(active->combo.substr(pos));
            break;
        }
        tokens.push_back(active->combo.substr(pos, found - pos));
        pos = found + 3;
    }
    if (tokens.empty()) return;

    float kScale = job.keyScale * scaleUnit;
    float fontSize = std::max(10.0f, std::round(16.0f * kScale));
    ComPtr<IDWriteTextFormat> tf;
    if (FAILED(dw->CreateTextFormat(L"Consolas", nullptr, DWRITE_FONT_WEIGHT_BOLD,
        DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_STRETCH_NORMAL, fontSize, L"en-us", &tf)) || !tf) {
        return;
    }
    tf->SetTextAlignment(DWRITE_TEXT_ALIGNMENT_CENTER);
    tf->SetParagraphAlignment(DWRITE_PARAGRAPH_ALIGNMENT_CENTER);

    float padX = 14.0f * kScale;
    float keyGap = 8.0f * kScale;
    float keyH = 38.0f * kScale;
    std::vector<float> widths(tokens.size(), 34.0f * kScale);
    float totalW = 24.0f * kScale + keyGap * (float)(tokens.size() - 1);
    for (size_t i = 0; i < tokens.size(); ++i) {
        std::wstring wt = utf8ToWide(tokens[i]);
        ComPtr<IDWriteTextLayout> tl;
        if (SUCCEEDED(dw->CreateTextLayout(wt.c_str(), (UINT32)wt.size(), tf.Get(), 600.0f, keyH, &tl)) && tl) {
            DWRITE_TEXT_METRICS tm = {};
            if (SUCCEEDED(tl->GetMetrics(&tm))) {
                widths[i] = std::max(34.0f * kScale, tm.width + padX * 2.0f);
            }
        }
        totalW += widths[i];
    }
    float boxH = keyH + 18.0f * kScale;

    float bx = ((float)job.width - totalW) * 0.5f;
    float by = (float)job.height - boxH - 46.0f * scaleUnit;
    if (job.keyPos == 1) bx = 42.0f * scaleUnit;
    else if (job.keyPos == 2) bx = (float)job.width - totalW - 42.0f * scaleUnit;
    else if (job.keyPos == 3) by = 38.0f * scaleUnit;
    by += (1.0f - fadeIn) * 12.0f * scaleUnit;

    D2D1_ROUNDED_RECT pill = D2D1::RoundedRect(D2D1::RectF(bx, by, bx + totalW, by + boxH), 16.0f * kScale, 16.0f * kScale);
    brush->SetColor(D2D1::ColorF(10.0f / 255.0f, 12.0f / 255.0f, 18.0f / 255.0f, 0.88f * alpha));
    d2d->FillRoundedRectangle(pill, brush);
    brush->SetColor(D2D1::ColorF(245.0f / 255.0f, 197.0f / 255.0f, 24.0f / 255.0f, 0.42f * alpha));
    d2d->DrawRoundedRectangle(pill, brush, 1.5f);

    float cx = bx + 12.0f * kScale;
    float ky = by + 9.0f * kScale;
    for (size_t i = 0; i < tokens.size(); ++i) {
        float kw = widths[i];
        bool isMod = (tokens[i] == "Ctrl" || tokens[i] == "Shift" || tokens[i] == "Alt" || tokens[i] == "Win");
        D2D1_ROUNDED_RECT kr = D2D1::RoundedRect(D2D1::RectF(cx, ky, cx + kw, ky + keyH), 9.0f * kScale, 9.0f * kScale);
        brush->SetColor(isMod
            ? D2D1::ColorF(245.0f / 255.0f, 197.0f / 255.0f, 24.0f / 255.0f, 0.16f * alpha)
            : D2D1::ColorF(27.0f / 255.0f, 32.0f / 255.0f, 48.0f / 255.0f, alpha));
        d2d->FillRoundedRectangle(kr, brush);
        brush->SetColor(isMod
            ? D2D1::ColorF(245.0f / 255.0f, 197.0f / 255.0f, 24.0f / 255.0f, 0.65f * alpha)
            : D2D1::ColorF(1.0f, 1.0f, 1.0f, 0.14f * alpha));
        d2d->DrawRoundedRectangle(kr, brush, 1.2f);

        std::wstring wt = utf8ToWide(tokens[i]);
        brush->SetColor(isMod
            ? D2D1::ColorF(250.0f / 255.0f, 204.0f / 255.0f, 21.0f / 255.0f, alpha)
            : D2D1::ColorF(248.0f / 255.0f, 250.0f / 255.0f, 252.0f / 255.0f, alpha));
        drawD2DTextInRect(d2d, dw, wt, tf.Get(), D2D1::RectF(cx, ky, cx + kw, ky + keyH), brush);
        cx += kw + keyGap;
    }
}

static float computeAnnotationFadeAlpha(double startMs, double endMs, double timeMs) {
    double span = std::max(1.0, endMs - startMs);
    double fadeMs = std::min(200.0, span * 0.25);
    double fadeIn = fadeMs > 1.0 ? std::clamp((timeMs - startMs) / fadeMs, 0.0, 1.0) : 1.0;
    double fadeOut = fadeMs > 1.0 ? std::clamp((endMs - timeMs) / fadeMs, 0.0, 1.0) : 1.0;
    return (float)std::min(fadeIn, fadeOut);
}

static void drawD2DTextAndArrowAnnotations(
    ID2D1DeviceContext* d2d,
    ID2D1Factory1* d2dFactory,
    IDWriteFactory* dw,
    ID2D1SolidColorBrush* brush,
    ID2D1StrokeStyle* roundStroke,
    const RenderJob& job,
    double timeMs,
    float scaleUnit
) {
    for (const auto& ann : job.annotations) {
        if (ann.type == 0) continue; // blur handled by HLSL
        if (timeMs < ann.startMs || timeMs > ann.endMs) continue;
        float annAlpha = computeAnnotationFadeAlpha(ann.startMs, ann.endMs, timeMs);
        if (annAlpha <= 0.01f) continue;

        float x = ann.x * (float)job.width;
        float y = ann.y * (float)job.height;
        float w = ann.w * (float)job.width;
        float h = ann.h * (float)job.height;

        if (ann.type == 1 && dw) { // text callout
            bool showPill = !ann.bgTransparent && ann.bgColor.a > 0.01f;
            if (showPill) {
                D2D1_ROUNDED_RECT rr = D2D1::RoundedRect(D2D1::RectF(x, y, x + w, y + h), 12.0f * scaleUnit, 12.0f * scaleUnit);
                brush->SetColor(toD2D(ann.bgColor, annAlpha));
                d2d->FillRoundedRectangle(rr, brush);
                brush->SetColor(toD2D(ann.color, annAlpha));
                d2d->DrawRoundedRectangle(rr, brush, 2.0f * scaleUnit);
            }
            float fSize = std::max(12.0f, std::round(ann.fontSize * scaleUnit));
            ComPtr<IDWriteTextFormat> tf;
            if (SUCCEEDED(dw->CreateTextFormat(L"Segoe UI", nullptr, DWRITE_FONT_WEIGHT_BOLD,
                DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_STRETCH_NORMAL, fSize, L"en-us", &tf)) && tf) {
                tf->SetTextAlignment(DWRITE_TEXT_ALIGNMENT_CENTER);
                tf->SetParagraphAlignment(DWRITE_PARAGRAPH_ALIGNMENT_CENTER);
                tf->SetWordWrapping(DWRITE_WORD_WRAPPING_WRAP);
                std::wstring wt = utf8ToWide(ann.text.empty() ? "Callout" : ann.text);
                D2D1_RECT_F tr = D2D1::RectF(x + 8.0f * scaleUnit, y, x + w - 8.0f * scaleUnit, y + h);
                if (!showPill) {
                    float st = std::max(1.5f, fSize * 0.08f);
                    brush->SetColor(D2D1::ColorF(0, 0, 0, 0.85f * annAlpha));
                    static const float dirs[8][2] = { {-1,0},{1,0},{0,-1},{0,1},{-0.7f,-0.7f},{0.7f,-0.7f},{-0.7f,0.7f},{0.7f,0.7f} };
                    for (int k = 0; k < 8; ++k) {
                        D2D1_RECT_F sr = D2D1::RectF(tr.left + dirs[k][0] * st, tr.top + dirs[k][1] * st,
                            tr.right + dirs[k][0] * st, tr.bottom + dirs[k][1] * st);
                        drawD2DTextInRect(d2d, dw, wt, tf.Get(), sr, brush);
                    }
                }
                brush->SetColor(toD2D(ann.color, annAlpha));
                drawD2DTextInRect(d2d, dw, wt, tf.Get(), tr, brush);
            }
        } else if (ann.type == 2 && d2dFactory) { // arrow
            float cx = x + w * 0.5f;
            float cy = y + h * 0.5f;
            float headLen = std::clamp(std::min(w, h) * 0.24f, 10.0f, 22.0f);
            float len = std::max(12.0f, std::min(w, h) * 0.42f - headLen * 0.25f);
            D2D1_MATRIX_3X2_F saved;
            d2d->GetTransform(&saved);
            d2d->SetTransform(D2D1::Matrix3x2F::Rotation(ann.arrowAngle) * D2D1::Matrix3x2F::Translation(cx, cy) * saved);

            brush->SetColor(toD2D(ann.color, annAlpha));
            d2d->DrawLine(D2D1::Point2F(-len, 0.0f), D2D1::Point2F(len - headLen * 0.45f, 0.0f),
                brush, std::max(3.5f, 5.5f * scaleUnit), roundStroke);

            ComPtr<ID2D1PathGeometry> head;
            ComPtr<ID2D1GeometrySink> sink;
            if (SUCCEEDED(d2dFactory->CreatePathGeometry(&head)) && SUCCEEDED(head->Open(&sink))) {
                sink->BeginFigure(D2D1::Point2F(len + headLen * 0.35f, 0.0f), D2D1_FIGURE_BEGIN_FILLED);
                sink->AddLine(D2D1::Point2F(len - headLen * 0.65f, -headLen * 0.55f));
                sink->AddLine(D2D1::Point2F(len - headLen * 0.65f, headLen * 0.55f));
                sink->EndFigure(D2D1_FIGURE_END_CLOSED);
                sink->Close();
                d2d->FillGeometry(head.Get(), brush);
            }
            d2d->SetTransform(saved);
        }
    }
}

static void drawD2DCaptions(
    ID2D1DeviceContext* d2d,
    IDWriteFactory* dw,
    ID2D1SolidColorBrush* textBrush,
    ID2D1SolidColorBrush* hiBrush,
    ID2D1SolidColorBrush* bgBrush,
    const RenderJob& job,
    double timeMs,
    float scaleUnit
) {
    if (!job.capEnabled || job.captions.empty() || !dw) return;
    const CaptionSpec* cue = nullptr;
    for (const auto& c : job.captions) {
        if (timeMs >= c.startMs && timeMs <= c.endMs) { cue = &c; break; }
    }
    if (!cue) return;

    float W = (float)job.width;
    float H = (float)job.height;
    float narrowFactor = (W < H) ? std::max(0.68f, W / (H * 0.72f)) : 1.0f;
    float fontSize = std::max(18.0f, std::round(job.capFontSize * scaleUnit * narrowFactor));

    ComPtr<IDWriteTextFormat> tf;
    if (FAILED(dw->CreateTextFormat(L"Segoe UI", nullptr, DWRITE_FONT_WEIGHT_EXTRA_BOLD,
        DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_STRETCH_NORMAL, fontSize, L"en-us", &tf)) || !tf) {
        return;
    }
    tf->SetTextAlignment(DWRITE_TEXT_ALIGNMENT_CENTER);
    tf->SetParagraphAlignment(DWRITE_PARAGRAPH_ALIGNMENT_CENTER);
    tf->SetWordWrapping(DWRITE_WORD_WRAPPING_WRAP);

    std::wstring wTxt;
    std::vector<std::pair<UINT32, UINT32>> wordRanges;
    bool hasWords = !cue->words.empty();
    if (hasWords) {
        for (size_t i = 0; i < cue->words.size(); ++i) {
            UINT32 st = (UINT32)wTxt.size();
            std::wstring ww = utf8ToWide(cue->words[i].word);
            wTxt += ww;
            wordRanges.push_back({ st, (UINT32)ww.size() });
            if (i + 1 < cue->words.size()) wTxt += L" ";
        }
    } else {
        wTxt = utf8ToWide(cue->text);
    }
    if (wTxt.empty()) return;

    float padX = std::round(22.0f * scaleUnit * narrowFactor);
    float padY = std::round(12.0f * scaleUnit * narrowFactor);
    float maxTextW = std::max(120.0f, W * 0.84f - padX * 2.0f);
    float maxBoxH = H * 0.35f;

    ComPtr<IDWriteTextLayout> layout;
    if (FAILED(dw->CreateTextLayout(wTxt.c_str(), (UINT32)wTxt.size(), tf.Get(), maxTextW, maxBoxH, &layout)) || !layout) {
        return;
    }

    DWRITE_TEXT_METRICS tm = {};
    if (FAILED(layout->GetMetrics(&tm))) return;

    float boxW = std::min(W * 0.9f, tm.width + padX * 2.0f);
    float boxH = tm.height + padY * 2.0f;
    float bx = (W - boxW) * 0.5f;
    float by = std::max(padY, H - boxH - H * job.capBottomOffset);

    float alpha = 1.0f;
    if (job.capAnim == 1) { // fade
        float fi = (float)std::min(1.0, (timeMs - cue->startMs) / 180.0);
        float fo = (float)std::min(1.0, (cue->endMs - timeMs) / 180.0);
        alpha = std::clamp(std::min(fi, fo), 0.0f, 1.0f);
    }
    if (alpha <= 0.01f) return;

    bool showBox = (job.capAnim != 3) && !job.capBgTransparent && job.capBgColor.a > 0.01f;
    if (showBox) {
        D2D1_ROUNDED_RECT rr = D2D1::RoundedRect(D2D1::RectF(bx, by, bx + boxW, by + boxH), 14.0f * scaleUnit, 14.0f * scaleUnit);
        bgBrush->SetColor(toD2D(job.capBgColor, alpha));
        d2d->FillRoundedRectangle(rr, bgBrush);
        bgBrush->SetColor(D2D1::ColorF(1, 1, 1, 0.12f * alpha));
        d2d->DrawRoundedRectangle(rr, bgBrush, 1.0f);
    }

    // Center layout vertically inside box
    float ox = (W - maxTextW) * 0.5f;
    float oy = by + padY - tm.top;

    // Reels/Pop stroke + shadow when no frosted pill box
    if (!showBox) {
        float stroke = std::max(2.0f, fontSize * 0.07f);
        bgBrush->SetColor(D2D1::ColorF(0, 0, 0, 0.88f * alpha));
        static const float dirs[8][2] = {
            {-1, 0}, {1, 0}, {0, -1}, {0, 1},
            {-0.707f, -0.707f}, {0.707f, -0.707f}, {-0.707f, 0.707f}, {0.707f, 0.707f}
        };
        for (int k = 0; k < 8; ++k) {
            d2d->DrawTextLayout(D2D1::Point2F(ox + dirs[k][0] * stroke, oy + dirs[k][1] * stroke), layout.Get(), bgBrush);
        }
        bgBrush->SetColor(D2D1::ColorF(0, 0, 0, 0.65f * alpha));
        d2d->DrawTextLayout(D2D1::Point2F(ox, oy + std::max(2.0f, 3.0f * scaleUnit)), layout.Get(), bgBrush);
    }

    textBrush->SetColor(toD2D(job.capTextColor, alpha));
    hiBrush->SetColor(toD2D(job.capHighlightColor, alpha));

    if (hasWords && (job.capAnim == 2 || job.capAnim == 3)) {
        for (size_t i = 0; i < cue->words.size(); ++i) {
            if (timeMs >= cue->words[i].startMs && timeMs <= cue->words[i].endMs && wordRanges[i].second > 0) {
                DWRITE_TEXT_RANGE rng = { wordRanges[i].first, wordRanges[i].second };
                layout->SetDrawingEffect(hiBrush, rng);
            }
        }
    }

    d2d->DrawTextLayout(D2D1::Point2F(ox, oy), layout.Get(), textBrush);
}

// ── Main Zero-Copy GPU Render Loop ────────────────────────────────────────────

static int runRender(const RenderJob& job) {
    // 1. Pick discrete NVIDIA/AMD/Intel hardware GPU adapter (highest dedicated VRAM)
    ComPtr<IDXGIFactory1> factory;
    if (FAILED(CreateDXGIFactory1(IID_PPV_ARGS(&factory)))) {
        fprintf(stderr, "ERROR: CreateDXGIFactory1 failed\n");
        return 3;
    }
    ComPtr<IDXGIAdapter1> bestAdapter;
    SIZE_T bestVram = 0;
    bool foundNvidia = false;
    for (UINT i = 0;; ++i) {
        ComPtr<IDXGIAdapter1> ad;
        if (factory->EnumAdapters1(i, &ad) == DXGI_ERROR_NOT_FOUND) break;
        DXGI_ADAPTER_DESC1 desc = {};
        ad->GetDesc1(&desc);
        if (desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE) continue;
        bool isNvidia = (desc.VendorId == 0x10DE);
        if ((isNvidia && !foundNvidia) || (isNvidia == foundNvidia && desc.DedicatedVideoMemory > bestVram)) {
            bestAdapter = ad;
            bestVram = desc.DedicatedVideoMemory;
            foundNvidia = isNvidia;
        }
    }
    if (!bestAdapter) {
        fprintf(stderr, "ERROR: No hardware DXGI GPU adapter found\n");
        return 4;
    }
    DXGI_ADAPTER_DESC1 chosenDesc = {};
    bestAdapter->GetDesc1(&chosenDesc);
    fprintf(stderr, "GPU_ENGINE|D3D11+MF Zero-Copy|%ls|%lluMB\n",
        chosenDesc.Description, (unsigned long long)(chosenDesc.DedicatedVideoMemory / (1024 * 1024)));
    fflush(stderr);

    // 2. Create D3D11 Device + DXGI Device Manager + WIC Factory
    D3D_FEATURE_LEVEL flOut;
    D3D_FEATURE_LEVEL fls[] = { D3D_FEATURE_LEVEL_11_1, D3D_FEATURE_LEVEL_11_0 };
    ComPtr<ID3D11Device> dev;
    ComPtr<ID3D11DeviceContext> ctx;
    UINT flags = D3D11_CREATE_DEVICE_VIDEO_SUPPORT | D3D11_CREATE_DEVICE_BGRA_SUPPORT;
    if (FAILED(D3D11CreateDevice(bestAdapter.Get(), D3D_DRIVER_TYPE_UNKNOWN, nullptr, flags, fls, 2,
        D3D11_SDK_VERSION, &dev, &flOut, &ctx))) {
        fprintf(stderr, "ERROR: D3D11CreateDevice failed\n");
        return 5;
    }
    ComPtr<ID3D10Multithread> mt;
    if (SUCCEEDED(dev.As(&mt))) mt->SetMultithreadProtected(TRUE);

    UINT resetToken = 0;
    ComPtr<IMFDXGIDeviceManager> dxgiMgr;
    if (FAILED(MFCreateDXGIDeviceManager(&resetToken, &dxgiMgr)) || FAILED(dxgiMgr->ResetDevice(dev.Get(), resetToken))) {
        fprintf(stderr, "ERROR: MFCreateDXGIDeviceManager failed\n");
        return 6;
    }

    ComPtr<IWICImagingFactory> wicFactory;
    CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&wicFactory));

    // 3. Compile HLSL Shaders & Pipeline States
    ComPtr<ID3DBlob> vsBlob, bgBlob, cardBlob, blurBlob, camBlob;
    if (!compileShader(HLSL_FULLSCREEN_VS, "mainVS", "vs_5_0", vsBlob) ||
        !compileShader(HLSL_BG_PS, "mainPS", "ps_5_0", bgBlob) ||
        !compileShader(HLSL_SCREEN_CARD_PS, "mainPS", "ps_5_0", cardBlob) ||
        !compileShader(HLSL_BLUR_ANN_PS, "mainPS", "ps_5_0", blurBlob) ||
        !compileShader(HLSL_WEBCAM_PS, "mainPS", "ps_5_0", camBlob)) {
        return 7;
    }

    ComPtr<ID3D11VertexShader> vs;
    ComPtr<ID3D11PixelShader> bgPs, cardPs, blurPs, camPs;
    dev->CreateVertexShader(vsBlob->GetBufferPointer(), vsBlob->GetBufferSize(), nullptr, &vs);
    dev->CreatePixelShader(bgBlob->GetBufferPointer(), bgBlob->GetBufferSize(), nullptr, &bgPs);
    dev->CreatePixelShader(cardBlob->GetBufferPointer(), cardBlob->GetBufferSize(), nullptr, &cardPs);
    dev->CreatePixelShader(blurBlob->GetBufferPointer(), blurBlob->GetBufferSize(), nullptr, &blurPs);
    dev->CreatePixelShader(camBlob->GetBufferPointer(), camBlob->GetBufferSize(), nullptr, &camPs);

    D3D11_SAMPLER_DESC smpDesc = {};
    smpDesc.Filter = D3D11_FILTER_MIN_MAG_MIP_LINEAR;
    smpDesc.AddressU = smpDesc.AddressV = smpDesc.AddressW = D3D11_TEXTURE_ADDRESS_CLAMP;
    ComPtr<ID3D11SamplerState> linSmp;
    dev->CreateSamplerState(&smpDesc, &linSmp);

    D3D11_BLEND_DESC blendDesc = {};
    blendDesc.RenderTarget[0].BlendEnable = TRUE;
    blendDesc.RenderTarget[0].SrcBlend = D3D11_BLEND_SRC_ALPHA;
    blendDesc.RenderTarget[0].DestBlend = D3D11_BLEND_INV_SRC_ALPHA;
    blendDesc.RenderTarget[0].BlendOp = D3D11_BLEND_OP_ADD;
    blendDesc.RenderTarget[0].SrcBlendAlpha = D3D11_BLEND_ONE;
    blendDesc.RenderTarget[0].DestBlendAlpha = D3D11_BLEND_INV_SRC_ALPHA;
    blendDesc.RenderTarget[0].BlendOpAlpha = D3D11_BLEND_OP_ADD;
    blendDesc.RenderTarget[0].RenderTargetWriteMask = D3D11_COLOR_WRITE_ENABLE_ALL;
    ComPtr<ID3D11BlendState> alphaBlend;
    dev->CreateBlendState(&blendDesc, &alphaBlend);

    auto makeCb = [&](UINT byteW, ComPtr<ID3D11Buffer>& buf) {
        D3D11_BUFFER_DESC cd = {};
        cd.ByteWidth = (byteW + 15u) & ~15u;
        cd.Usage = D3D11_USAGE_DYNAMIC;
        cd.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
        cd.CPUAccessFlags = D3D11_CPU_ACCESS_WRITE;
        return SUCCEEDED(dev->CreateBuffer(&cd, nullptr, &buf));
    };
    ComPtr<ID3D11Buffer> bgCb, cardCb, blurCb, camCb;
    if (!makeCb(sizeof(BgCB), bgCb) || !makeCb(sizeof(ScreenCardCB), cardCb) ||
        !makeCb(sizeof(BlurAnnCB), blurCb) || !makeCb(sizeof(WebcamCB), camCb)) {
        return 8;
    }

    // 4. Create VRAM BGRA Render Target + Optional Blur Snapshot Target
    auto makeBgraRt = [&](ComPtr<ID3D11Texture2D>& tex, ComPtr<ID3D11RenderTargetView>& rtv, ComPtr<ID3D11ShaderResourceView>& srv) {
        D3D11_TEXTURE2D_DESC td = {};
        td.Width = job.width;
        td.Height = job.height;
        td.MipLevels = 1;
        td.ArraySize = 1;
        td.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
        td.SampleDesc.Count = 1;
        td.Usage = D3D11_USAGE_DEFAULT;
        td.BindFlags = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;
        if (FAILED(dev->CreateTexture2D(&td, nullptr, &tex))) return false;
        if (FAILED(dev->CreateRenderTargetView(tex.Get(), nullptr, &rtv))) return false;
        if (FAILED(dev->CreateShaderResourceView(tex.Get(), nullptr, &srv))) return false;
        return true;
    };

    ComPtr<ID3D11Texture2D> canvasTex, snapTex;
    ComPtr<ID3D11RenderTargetView> canvasRtv, snapRtv;
    ComPtr<ID3D11ShaderResourceView> canvasSrv, snapSrv;
    if (!makeBgraRt(canvasTex, canvasRtv, canvasSrv)) {
        fprintf(stderr, "ERROR: Failed to create VRAM canvas texture\n");
        return 8;
    }
    bool hasAnyBlurAnn = false;
    for (const auto& a : job.annotations) if (a.type == 0) { hasAnyBlurAnn = true; break; }
    if (hasAnyBlurAnn && !makeBgraRt(snapTex, snapRtv, snapSrv)) {
        fprintf(stderr, "ERROR: Failed to create VRAM blur snap texture\n");
        return 8;
    }

    // Optional static background image texture
    ComPtr<ID3D11Texture2D> bgImgTex;
    ComPtr<ID3D11ShaderResourceView> bgImgSrv;
    UINT bgImgW = 0, bgImgH = 0;
    if (job.bgType == 3 && !job.bgImagePath.empty()) {
        loadWicImageTexture(dev.Get(), wicFactory.Get(), job.bgImagePath, bgImgTex, bgImgSrv, bgImgW, bgImgH);
    }

    // 5. Initialize Direct2D 1.1 + DirectWrite on canvasTex
    ComPtr<ID2D1Factory1> d2dFactory;
    ComPtr<ID2D1Device> d2dDevice;
    ComPtr<ID2D1DeviceContext> d2dCtx;
    ComPtr<ID2D1Bitmap1> d2dTargetBmp;
    ComPtr<IDWriteFactory> dwriteFactory;
    ComPtr<ID2D1SolidColorBrush> brushA, brushB, brushC;
    ComPtr<ID2D1StrokeStyle> roundStroke;
    ComPtr<ID2D1PathGeometry> cursorArrowGeom;

    {
        D2D1_FACTORY_OPTIONS fOpts = {};
        if (SUCCEEDED(D2D1CreateFactory(D2D1_FACTORY_TYPE_MULTI_THREADED, __uuidof(ID2D1Factory1), &fOpts,
            reinterpret_cast<void**>(d2dFactory.GetAddressOf())))) {
            DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED, __uuidof(IDWriteFactory),
                reinterpret_cast<IUnknown**>(dwriteFactory.GetAddressOf()));

            ComPtr<IDXGIDevice> dxgiDev;
            ComPtr<IDXGISurface> dxgiSurf;
            if (SUCCEEDED(dev.As(&dxgiDev)) && SUCCEEDED(canvasTex.As(&dxgiSurf)) &&
                SUCCEEDED(d2dFactory->CreateDevice(dxgiDev.Get(), &d2dDevice)) &&
                SUCCEEDED(d2dDevice->CreateDeviceContext(D2D1_DEVICE_CONTEXT_OPTIONS_NONE, &d2dCtx))) {
                D2D1_BITMAP_PROPERTIES1 bp = D2D1::BitmapProperties1(
                    D2D1_BITMAP_OPTIONS_TARGET | D2D1_BITMAP_OPTIONS_CANNOT_DRAW,
                    D2D1::PixelFormat(DXGI_FORMAT_B8G8R8A8_UNORM, D2D1_ALPHA_MODE_PREMULTIPLIED),
                    96.0f, 96.0f
                );
                HRESULT hrBmp = d2dCtx->CreateBitmapFromDxgiSurface(dxgiSurf.Get(), &bp, &d2dTargetBmp);
                if (FAILED(hrBmp)) {
                    bp.pixelFormat.alphaMode = D2D1_ALPHA_MODE_IGNORE;
                    hrBmp = d2dCtx->CreateBitmapFromDxgiSurface(dxgiSurf.Get(), &bp, &d2dTargetBmp);
                }
                if (SUCCEEDED(hrBmp) && d2dTargetBmp) {
                    d2dCtx->SetTarget(d2dTargetBmp.Get());
                    d2dCtx->SetUnitMode(D2D1_UNIT_MODE_PIXELS);
                    d2dCtx->SetTextAntialiasMode(D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE);
                    d2dCtx->CreateSolidColorBrush(D2D1::ColorF(1, 1, 1, 1), &brushA);
                    d2dCtx->CreateSolidColorBrush(D2D1::ColorF(1, 1, 1, 1), &brushB);
                    d2dCtx->CreateSolidColorBrush(D2D1::ColorF(0, 0, 0, 0.8f), &brushC);

                    D2D1_STROKE_STYLE_PROPERTIES sp = D2D1::StrokeStyleProperties(
                        D2D1_CAP_STYLE_ROUND, D2D1_CAP_STYLE_ROUND, D2D1_CAP_STYLE_ROUND, D2D1_LINE_JOIN_ROUND);
                    d2dFactory->CreateStrokeStyle(&sp, nullptr, 0, &roundStroke);

                    // Pre-build vector arrow pointer geometry (exact Compositor.ts coordinates)
                    ComPtr<ID2D1GeometrySink> sink;
                    if (SUCCEEDED(d2dFactory->CreatePathGeometry(&cursorArrowGeom)) &&
                        SUCCEEDED(cursorArrowGeom->Open(&sink))) {
                        sink->BeginFigure(D2D1::Point2F(0.0f, 0.0f), D2D1_FIGURE_BEGIN_FILLED);
                        sink->AddLine(D2D1::Point2F(0.0f, 25.0f));
                        sink->AddLine(D2D1::Point2F(6.2f, 19.2f));
                        sink->AddLine(D2D1::Point2F(10.8f, 28.0f));
                        sink->AddLine(D2D1::Point2F(14.5f, 26.0f));
                        sink->AddLine(D2D1::Point2F(10.0f, 17.5f));
                        sink->AddLine(D2D1::Point2F(18.2f, 17.5f));
                        sink->EndFigure(D2D1_FIGURE_END_CLOSED);
                        sink->Close();
                    }
                }
            }
        }
    }

    // 6. Hardware D3D11 VideoProcessor (BGRA Full Rec.709 -> NV12 Studio Rec.709)
    ComPtr<ID3D11VideoDevice> vdev;
    ComPtr<ID3D11VideoContext> vctx;
    if (FAILED(dev.As(&vdev)) || FAILED(ctx.As(&vctx))) {
        fprintf(stderr, "ERROR: ID3D11VideoDevice unavailable\n");
        return 9;
    }
    D3D11_VIDEO_PROCESSOR_CONTENT_DESC vpDesc = {};
    vpDesc.InputFrameFormat = D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE;
    vpDesc.InputWidth = job.width;
    vpDesc.InputHeight = job.height;
    vpDesc.OutputWidth = job.width;
    vpDesc.OutputHeight = job.height;
    vpDesc.Usage = D3D11_VIDEO_USAGE_OPTIMAL_SPEED;
    ComPtr<ID3D11VideoProcessorEnumerator> vpEnum;
    ComPtr<ID3D11VideoProcessor> vp;
    if (FAILED(vdev->CreateVideoProcessorEnumerator(&vpDesc, &vpEnum)) ||
        FAILED(vdev->CreateVideoProcessor(vpEnum.Get(), 0, &vp))) {
        fprintf(stderr, "ERROR: CreateVideoProcessor failed\n");
        return 10;
    }
    ComPtr<ID3D11VideoContext1> vctx1;
    if (SUCCEEDED(vctx.As(&vctx1))) {
        vctx1->VideoProcessorSetStreamColorSpace1(vp.Get(), 0, DXGI_COLOR_SPACE_RGB_FULL_G22_NONE_P709);
        vctx1->VideoProcessorSetOutputColorSpace1(vp.Get(), DXGI_COLOR_SPACE_YCBCR_STUDIO_G22_LEFT_P709);
    }

    D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC vpInDesc = {};
    vpInDesc.ViewDimension = D3D11_VPIV_DIMENSION_TEXTURE2D;
    ComPtr<ID3D11VideoProcessorInputView> vpInView;
    if (FAILED(vdev->CreateVideoProcessorInputView(canvasTex.Get(), vpEnum.Get(), &vpInDesc, &vpInView))) {
        fprintf(stderr, "ERROR: CreateVideoProcessorInputView failed\n");
        return 11;
    }

    // Pipelined NV12 VRAM ring buffer (exact ShutDaCut v2 synchronization architecture)
    const bool highVramGpu = (bestVram >= (SIZE_T)5 * 1024 * 1024 * 1024);
    const int ringN = highVramGpu ? 24 : 12;
    const size_t deferEncFrames = highVramGpu ? 8 : 4;
    D3D11_QUERY_DESC readyDesc = { D3D11_QUERY_EVENT, 0 };
    std::vector<ComPtr<ID3D11Query>> frameReady(ringN);
    std::vector<ComPtr<ID3D11Texture2D>> outNv12Ring(ringN);
    std::vector<ComPtr<ID3D11VideoProcessorOutputView>> vpOutViews(ringN);
    std::vector<ULONG> ringBaseRef(ringN, 0);

    for (int i = 0; i < ringN; ++i) {
        if (FAILED(dev->CreateQuery(&readyDesc, &frameReady[i]))) return 18;
        D3D11_TEXTURE2D_DESC td = {};
        td.Width = job.width;
        td.Height = job.height;
        td.MipLevels = 1;
        td.ArraySize = 1;
        td.Format = DXGI_FORMAT_NV12;
        td.SampleDesc.Count = 1;
        td.Usage = D3D11_USAGE_DEFAULT;
        td.BindFlags = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;
        if (FAILED(dev->CreateTexture2D(&td, nullptr, &outNv12Ring[i]))) return 12;
        D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC vpOutDesc = {};
        vpOutDesc.ViewDimension = D3D11_VPOV_DIMENSION_TEXTURE2D;
        if (FAILED(vdev->CreateVideoProcessorOutputView(outNv12Ring[i].Get(), vpEnum.Get(), &vpOutDesc, &vpOutViews[i]))) return 13;
        ringBaseRef[i] = getRefCount(outNv12Ring[i].Get());
    }

    // 7. Zero-Copy Media Foundation SinkWriter (Hardware NVENC/AMF/QSV H.264 MFT)
    ComPtr<IMFAttributes> sinkAttrs;
    MFCreateAttributes(&sinkAttrs, 4);
    sinkAttrs->SetUnknown(MF_SINK_WRITER_D3D_MANAGER, dxgiMgr.Get());
    sinkAttrs->SetUINT32(MF_READWRITE_ENABLE_HARDWARE_TRANSFORMS, TRUE);

    std::wstring wOut = utf8ToWide(job.outputPath);
    ComPtr<IMFSinkWriter> writer;
    if (FAILED(MFCreateSinkWriterFromURL(wOut.c_str(), nullptr, sinkAttrs.Get(), &writer))) {
        fprintf(stderr, "ERROR: MFCreateSinkWriterFromURL failed\n");
        return 14;
    }

    ComPtr<IMFMediaType> encOutType;
    MFCreateMediaType(&encOutType);
    encOutType->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video);
    encOutType->SetGUID(MF_MT_SUBTYPE, MFVideoFormat_H264);
    encOutType->SetUINT32(MF_MT_AVG_BITRATE, job.bitrateBps);
    encOutType->SetUINT32(MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive);
    MFSetAttributeSize(encOutType.Get(), MF_MT_FRAME_SIZE, job.width, job.height);
    MFSetAttributeRatio(encOutType.Get(), MF_MT_FRAME_RATE, job.fps, 1);
    MFSetAttributeRatio(encOutType.Get(), MF_MT_PIXEL_ASPECT_RATIO, 1, 1);
    encOutType->SetUINT32(MF_MT_YUV_MATRIX, MFVideoTransferMatrix_BT709);
    encOutType->SetUINT32(MF_MT_VIDEO_PRIMARIES, MFVideoPrimaries_BT709);
    encOutType->SetUINT32(MF_MT_TRANSFER_FUNCTION, MFVideoTransFunc_709);
    encOutType->SetUINT32(MF_MT_MPEG2_PROFILE, eAVEncH264VProfile_High);

    DWORD streamIdx = 0;
    if (FAILED(writer->AddStream(encOutType.Get(), &streamIdx))) {
        fprintf(stderr, "ERROR: SinkWriter AddStream failed\n");
        return 15;
    }

    ComPtr<IMFMediaType> encInType;
    MFCreateMediaType(&encInType);
    encInType->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video);
    encInType->SetGUID(MF_MT_SUBTYPE, MFVideoFormat_NV12);
    encInType->SetUINT32(MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive);
    MFSetAttributeSize(encInType.Get(), MF_MT_FRAME_SIZE, job.width, job.height);
    MFSetAttributeRatio(encInType.Get(), MF_MT_FRAME_RATE, job.fps, 1);
    MFSetAttributeRatio(encInType.Get(), MF_MT_PIXEL_ASPECT_RATIO, 1, 1);
    encInType->SetUINT32(MF_MT_YUV_MATRIX, MFVideoTransferMatrix_BT709);
    encInType->SetUINT32(MF_MT_VIDEO_PRIMARIES, MFVideoPrimaries_BT709);
    encInType->SetUINT32(MF_MT_TRANSFER_FUNCTION, MFVideoTransFunc_709);

    if (FAILED(writer->SetInputMediaType(streamIdx, encInType.Get(), nullptr))) {
        fprintf(stderr, "ERROR: SinkWriter SetInputMediaType failed\n");
        return 16;
    }

    ComPtr<ICodecAPI> codecApi;
    if (SUCCEEDED(writer->GetServiceForStream(streamIdx, GUID_NULL, IID_PPV_ARGS(&codecApi))) && codecApi) {
        VARIANT v;
        VariantInit(&v);
        v.vt = VT_UI4;
        v.ulVal = (ULONG)eAVEncCommonRateControlMode_PeakConstrainedVBR;
        codecApi->SetValue(&CODECAPI_AVEncCommonRateControlMode, &v);
        v.ulVal = (ULONG)job.bitrateBps;
        codecApi->SetValue(&CODECAPI_AVEncCommonMeanBitRate, &v);
        v.ulVal = (ULONG)std::min<uint64_t>(150000000ULL, ((uint64_t)job.bitrateBps * 5ULL) / 4ULL);
        codecApi->SetValue(&CODECAPI_AVEncCommonMaxBitRate, &v);
        v.ulVal = (ULONG)std::max(15, job.gopFrames);
        codecApi->SetValue(&CODECAPI_AVEncMPVGOPSize, &v);
        v.ulVal = (ULONG)std::clamp(job.qualityVsSpeed, 10, 100);
        codecApi->SetValue(&CODECAPI_AVEncCommonQualityVsSpeed, &v);
    }

    if (FAILED(writer->BeginWriting())) {
        fprintf(stderr, "ERROR: SinkWriter BeginWriting failed\n");
        return 17;
    }

    // 8. Open Sequential Hardware Decoders (Screen + Optional Webcam)
    VideoStreamDecoder screenDec;
    screenDec.spec = job.screen;
    if (!screenDec.open(dev.Get(), dxgiMgr.Get(), job.ffmpegPath, job.frames[0].srcMs)) {
        fprintf(stderr, "ERROR: Failed to open screen video decoder\n");
        return 21;
    }

    VideoStreamDecoder webcamDec;
    bool webcamReady = false;
    if (job.hasWebcam && job.webcamEnabled) {
        webcamDec.spec = job.webcam;
        webcamReady = webcamDec.open(dev.Get(), dxgiMgr.Get(), job.ffmpegPath, job.frames[0].srcMs);
    }

    // 9. Master Single-Process Zero-Copy GPU Render Loop
    const int totalFrames = (int)job.frames.size();
    const double totalDurSec = (double)totalFrames / (double)job.fps;
    const LONGLONG frameDur100ns = (LONGLONG)std::llround(10000000.0 / job.fps);
    const float W = (float)job.width;
    const float H = (float)job.height;
    const float scaleUnit = H / 1080.0f;
    const float chromeH = getDeviceChromeHeight(job.deviceFrame, scaleUnit);
    const float padPx = job.padding * scaleUnit;
    const float cardRadius = job.borderRadius * scaleUnit;

    D3D11_VIEWPORT vpRect = { 0, 0, W, H, 0.0f, 1.0f };
    const float blendFactor[4] = { 0, 0, 0, 0 };

    auto tStart = std::chrono::steady_clock::now();

    struct PendingEncFrame { int frameIdx; int ringIdx; };
    std::deque<PendingEncFrame> pendingEnc;

    auto submitReadyFrame = [&](const PendingEncFrame& pf) -> int {
        const auto waitStart = std::chrono::steady_clock::now();
        for (;;) {
            const HRESULT ready = ctx->GetData(frameReady[pf.ringIdx].Get(), nullptr, 0, D3D11_ASYNC_GETDATA_DONOTFLUSH);
            if (ready == S_OK) break;
            const auto waited = std::chrono::steady_clock::now() - waitStart;
            if (FAILED(ready) || waited >= std::chrono::seconds(5)) {
                fprintf(stderr, "ERROR: GPU frame %d did not complete (hr=0x%08X)\n", pf.frameIdx, (unsigned)ready);
                return 18;
            }
            if (waited < std::chrono::milliseconds(1)) SwitchToThread();
            else Sleep(1);
        }

        ComPtr<IMFMediaBuffer> outBuf;
        if (FAILED(MFCreateDXGISurfaceBuffer(__uuidof(ID3D11Texture2D), outNv12Ring[pf.ringIdx].Get(), 0, FALSE, &outBuf))) {
            return 18;
        }
        ComPtr<IMF2DBuffer> buf2d;
        if (SUCCEEDED(outBuf.As(&buf2d))) {
            DWORD len = 0;
            if (SUCCEEDED(buf2d->GetContiguousLength(&len))) outBuf->SetCurrentLength(len);
        }
        ComPtr<IMFSample> outSample;
        MFCreateSample(&outSample);
        outSample->AddBuffer(outBuf.Get());
        outSample->SetSampleTime((LONGLONG)pf.frameIdx * frameDur100ns);
        outSample->SetSampleDuration(frameDur100ns);

        HRESULT whr = writer->WriteSample(streamIdx, outSample.Get());
        if (FAILED(whr)) {
            fprintf(stderr, "ERROR: WriteSample failed at frame %d (hr=0x%08X)\n", pf.frameIdx, (unsigned)whr);
            return 19;
        }
        return 0;
    };

    auto restoreD3DState = [&]() {
        ctx->OMSetRenderTargets(1, canvasRtv.GetAddressOf(), nullptr);
        ctx->RSSetViewports(1, &vpRect);
        ctx->RSSetState(nullptr);
        ctx->OMSetDepthStencilState(nullptr, 0);
        ctx->IASetInputLayout(nullptr);
        ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
        ctx->VSSetShader(vs.Get(), nullptr, 0);
        ctx->PSSetSamplers(0, 1, linSmp.GetAddressOf());
    };

    for (int f = 0; f < totalFrames; ++f) {
        const FrameSpec& fr = job.frames[f];

        // Advance sequential decoders
        bool hasScreenFrame = screenDec.advanceTo(dev.Get(), ctx.Get(), fr.srcMs);
        bool hasWebcamFrame = (webcamReady && fr.webcamLayout != 0)
            ? webcamDec.advanceTo(dev.Get(), ctx.Get(), fr.srcMs)
            : false;

        restoreD3DState();

        // ── Pass 1: Background (solid / gradient / animated aurora / image) ──
        ctx->OMSetBlendState(nullptr, blendFactor, 0xFFFFFFFF);
        ctx->PSSetShader(bgPs.Get(), nullptr, 0);
        {
            D3D11_MAPPED_SUBRESOURCE mapped = {};
            if (SUCCEEDED(ctx->Map(bgCb.Get(), 0, D3D11_MAP_WRITE_DISCARD, 0, &mapped))) {
                BgCB* cb = (BgCB*)mapped.pData;
                memset(cb, 0, sizeof(BgCB));
                cb->dimsAndMode[0] = W;
                cb->dimsAndMode[1] = H;
                cb->dimsAndMode[2] = (float)job.bgType;
                cb->dimsAndMode[3] = (float)(fr.tMs / 1000.0);
                cb->solidAndAng[0] = job.bgSolid.r;
                cb->solidAndAng[1] = job.bgSolid.g;
                cb->solidAndAng[2] = job.bgSolid.b;
                cb->solidAndAng[3] = job.bgAngleDeg * (kPi / 180.0f);
                cb->stop0[0] = job.bgStop0.r; cb->stop0[1] = job.bgStop0.g; cb->stop0[2] = job.bgStop0.b; cb->stop0[3] = (float)bgImgW;
                cb->stop1[0] = job.bgStop1.r; cb->stop1[1] = job.bgStop1.g; cb->stop1[2] = job.bgStop1.b; cb->stop1[3] = (float)bgImgH;
                cb->stop2[0] = job.bgStop2.r; cb->stop2[1] = job.bgStop2.g; cb->stop2[2] = job.bgStop2.b; cb->stop2[3] = job.bgBlurPx;
                int orbN = std::min(6, (int)job.bgOrbs.size());
                cb->orbCount[0] = (float)orbN;
                cb->orbCount[1] = (bgImgSrv != nullptr) ? 1.0f : 0.0f;
                for (int i = 0; i < orbN; ++i) {
                    cb->orbPosR[i][0] = job.bgOrbs[i].x;
                    cb->orbPosR[i][1] = job.bgOrbs[i].y;
                    cb->orbPosR[i][2] = job.bgOrbs[i].r;
                    cb->orbPosR[i][3] = job.bgOrbs[i].alpha;
                    cb->orbColor[i][0] = job.bgOrbs[i].color.r;
                    cb->orbColor[i][1] = job.bgOrbs[i].color.g;
                    cb->orbColor[i][2] = job.bgOrbs[i].color.b;
                }
                ctx->Unmap(bgCb.Get(), 0);
            }
            ID3D11ShaderResourceView* s = bgImgSrv.Get();
            ctx->PSSetConstantBuffers(0, 1, bgCb.GetAddressOf());
            ctx->PSSetShaderResources(0, 1, &s);
            ctx->Draw(3, 0);
            ID3D11ShaderResourceView* ns = nullptr;
            ctx->PSSetShaderResources(0, 1, &ns);
        }

        // ── Fullscreen Webcam Branch (matches Compositor.ts lines 1138-1182) ──
        if (fr.webcamLayout == 3 && hasWebcamFrame) {
            ctx->OMSetBlendState(alphaBlend.Get(), blendFactor, 0xFFFFFFFF);
            ctx->PSSetShader(camPs.Get(), nullptr, 0);
            D3D11_MAPPED_SUBRESOURCE mapped = {};
            if (SUCCEEDED(ctx->Map(camCb.Get(), 0, D3D11_MAP_WRITE_DISCARD, 0, &mapped))) {
                WebcamCB* cb = (WebcamCB*)mapped.pData;
                cb->outDims[0] = W; cb->outDims[1] = H; cb->outDims[2] = scaleUnit;
                cb->outDims[3] = webcamDec.isRgbaStream ? 1.0f : 0.0f;
                cb->boxRect[0] = padPx; cb->boxRect[1] = padPx;
                cb->boxRect[2] = std::max(2.0f, W - padPx * 2.0f);
                cb->boxRect[3] = std::max(2.0f, H - padPx * 2.0f);
                cb->srcParams[0] = (float)webcamDec.srcW / (float)std::max(1u, webcamDec.srcH);
                cb->srcParams[1] = (float)webcamDec.srcW / (float)std::max(1u, webcamDec.texW);
                cb->srcParams[2] = (float)webcamDec.srcH / (float)std::max(1u, webcamDec.texH);
                cb->srcParams[3] = webcamDec.detectedBt601 ? 1.0f : 0.0f;
                cb->style0[0] = cardRadius;
                cb->style0[1] = job.webcamMirror ? 1.0f : 0.0f;
                cb->style0[2] = 0.0f;
                cb->style0[3] = 0.0f;
                cb->borderCol[0] = cb->borderCol[1] = cb->borderCol[2] = cb->borderCol[3] = 0.0f;
                cb->borderW[0] = 0.0f; cb->borderW[1] = 0.0f;
                ctx->Unmap(camCb.Get(), 0);
            }
            ID3D11ShaderResourceView* srvs[3] = { webcamDec.srvY.Get(), webcamDec.srvUV.Get(), webcamDec.srvRgba.Get() };
            ctx->PSSetConstantBuffers(0, 1, camCb.GetAddressOf());
            ctx->PSSetShaderResources(0, 3, srvs);
            ctx->Draw(3, 0);
            ID3D11ShaderResourceView* nsrvs[3] = { nullptr, nullptr, nullptr };
            ctx->PSSetShaderResources(0, 3, nsrvs);
        } else {
            // ── Pass 2: Screen Card + Shadow + Camera Zoom/Pan/3D Skew + Motion Blur ──
            float splitReserve = (fr.webcamLayout == 2 && hasWebcamFrame) ? (W * 0.3f) : 0.0f;
            float availW = std::max(64.0f, W - padPx * 2.0f - splitReserve);
            float availH = std::max(64.0f, H - padPx * 2.0f);
            float srcAspect = (float)screenDec.srcW / (float)std::max(1u, screenDec.srcH);
            float availVideoH = std::max(64.0f, availH - chromeH);
            float videoW = availW;
            float videoH = videoW / srcAspect;
            if (videoH > availVideoH) {
                videoH = availVideoH;
                videoW = videoH * srcAspect;
            }
            float frameW = videoW;
            float frameH = videoH + chromeH;
            float frameX = padPx + (availW - frameW) * 0.5f;
            float frameY = padPx + (availH - frameH) * 0.5f;
            float videoX = frameX;
            float videoY = frameY + chromeH;

            if (hasScreenFrame) {
                ctx->OMSetBlendState(alphaBlend.Get(), blendFactor, 0xFFFFFFFF);
                ctx->PSSetShader(cardPs.Get(), nullptr, 0);
                D3D11_MAPPED_SUBRESOURCE mapped = {};
                if (SUCCEEDED(ctx->Map(cardCb.Get(), 0, D3D11_MAP_WRITE_DISCARD, 0, &mapped))) {
                    ScreenCardCB* cb = (ScreenCardCB*)mapped.pData;
                    cb->outDims[0] = W; cb->outDims[1] = H; cb->outDims[2] = scaleUnit;
                    cb->outDims[3] = screenDec.isRgbaStream ? 1.0f : 0.0f;
                    cb->cam0[0] = fr.zoomScale; cb->cam0[1] = fr.camX; cb->cam0[2] = fr.camY; cb->cam0[3] = fr.blurPx;
                    cb->cam1[0] = fr.skewX; cb->cam1[1] = fr.skewY;
                    cb->cam1[2] = (float)screenDec.srcW / (float)std::max(1u, screenDec.texW);
                    cb->cam1[3] = (float)screenDec.srcH / (float)std::max(1u, screenDec.texH);
                    cb->frameRect[0] = frameX; cb->frameRect[1] = frameY; cb->frameRect[2] = frameW; cb->frameRect[3] = frameH;
                    cb->videoRect[0] = videoX; cb->videoRect[1] = videoY; cb->videoRect[2] = videoW; cb->videoRect[3] = videoH;
                    cb->style0[0] = cardRadius; cb->style0[1] = job.shadowIntensity;
                    cb->style0[2] = screenDec.detectedBt601 ? 1.0f : 0.0f;
                    cb->style0[3] = padPx;
                    ctx->Unmap(cardCb.Get(), 0);
                }
                ID3D11ShaderResourceView* srvs[3] = { screenDec.srvY.Get(), screenDec.srvUV.Get(), screenDec.srvRgba.Get() };
                ctx->PSSetConstantBuffers(0, 1, cardCb.GetAddressOf());
                ctx->PSSetShaderResources(0, 3, srvs);
                ctx->Draw(3, 0);
                ID3D11ShaderResourceView* nsrvs[3] = { nullptr, nullptr, nullptr };
                ctx->PSSetShaderResources(0, 3, nsrvs);
            }

            // ── Pass 2B: Camera-Space Direct2D (Device Chrome, Click Ripples, Vector Cursor) ──
            bool hasActiveClicks = false;
            if (job.cursorShow && job.clickEffect != 0) {
                for (const auto& ck : job.clicks) {
                    if (fr.srcMs >= ck.tMs && fr.srcMs <= ck.tMs + 520.0) { hasActiveClicks = true; break; }
                }
            }
            bool needCamD2D = d2dCtx && brushA && (job.deviceFrame != 0 || hasActiveClicks || (job.cursorShow && fr.cursorVisible && fr.cursorAlpha > 0.01f));
            if (needCamD2D) {
                ID3D11RenderTargetView* nullRtv = nullptr;
                ctx->OMSetRenderTargets(1, &nullRtv, nullptr);

                d2dCtx->BeginDraw();

                // Camera matrix matching Compositor.ts: translate(-cam) * skew * scale * translate(W/2, H/2)
                D2D1_MATRIX_3X2_F mTransNeg = D2D1::Matrix3x2F::Translation(-fr.camX, -fr.camY);
                D2D1_MATRIX_3X2_F mSkew = { 1.0f, fr.skewY, fr.skewX, 1.0f, 0.0f, 0.0f };
                D2D1_MATRIX_3X2_F mScale = D2D1::Matrix3x2F::Scale(fr.zoomScale, fr.zoomScale);
                D2D1_MATRIX_3X2_F mCenter = D2D1::Matrix3x2F::Translation(W * 0.5f, H * 0.5f);
                D2D1_MATRIX_3X2_F camMat = mTransNeg * mSkew * mScale * mCenter;
                d2dCtx->SetTransform(camMat);

                // Clip to rounded frame card
                ComPtr<ID2D1RoundedRectangleGeometry> clipGeom;
                bool pushedClip = false;
                if (d2dFactory && SUCCEEDED(d2dFactory->CreateRoundedRectangleGeometry(
                    D2D1::RoundedRect(D2D1::RectF(frameX, frameY, frameX + frameW, frameY + frameH),
                        std::min(cardRadius, std::min(frameW, frameH) * 0.5f),
                        std::min(cardRadius, std::min(frameW, frameH) * 0.5f)), &clipGeom))) {
                    D2D1_LAYER_PARAMETERS1 lp = D2D1::LayerParameters1(
                        D2D1::RectF(frameX, frameY, frameX + frameW, frameY + frameH),
                        clipGeom.Get(), D2D1_ANTIALIAS_MODE_PER_PRIMITIVE);
                    d2dCtx->PushLayer(&lp, nullptr);
                    pushedClip = true;
                }

                // Device chrome
                if (job.deviceFrame != 0) {
                    drawD2DDeviceChrome(d2dCtx.Get(), dwriteFactory.Get(), brushA.Get(),
                        job.deviceFrame, frameX, frameY, frameW, frameH, chromeH, cardRadius, job.deviceFrameTitle, scaleUnit);
                }

                // Click effects
                if (hasActiveClicks) {
                    const double clickDur = 520.0;
                    for (const auto& ck : job.clicks) {
                        if (fr.srcMs < ck.tMs || fr.srcMs > ck.tMs + clickDur) continue;
                        float p = (float)((fr.srcMs - ck.tMs) / clickDur);
                        float cx = videoX + ck.x * videoW;
                        float cy = videoY + ck.y * videoH;
                        float alpha = std::pow(1.0f - p, 1.6f);
                        if (job.clickEffect == 1) { // ripple
                            brushA->SetColor(toD2D(job.clickEffectColor, alpha));
                            float r = (10.0f + p * 54.0f) * scaleUnit;
                            d2dCtx->DrawEllipse(D2D1::Ellipse(D2D1::Point2F(cx, cy), r, r),
                                brushA.Get(), std::max(1.5f, 4.5f * (1.0f - p) * scaleUnit));
                        } else if (job.clickEffect == 2) { // echo
                            brushA->SetColor(toD2D(job.clickEffectColor, alpha));
                            for (float off : { 0.0f, 0.18f }) {
                                float ep = std::max(0.0f, (p - off) / (1.0f - off));
                                if (ep <= 0.0f) continue;
                                float r = (8.0f + ep * 48.0f) * scaleUnit;
                                d2dCtx->DrawEllipse(D2D1::Ellipse(D2D1::Point2F(cx, cy), r, r), brushA.Get(), 2.5f * scaleUnit);
                            }
                        } else if (job.clickEffect == 3) { // spotlight
                            float rad = (24.0f + p * 40.0f) * scaleUnit;
                            D2D1_GRADIENT_STOP stops[2] = {
                                { 0.0f, toD2D(job.clickEffectColor, alpha) },
                                { 1.0f, D2D1::ColorF(job.clickEffectColor.r, job.clickEffectColor.g, job.clickEffectColor.b, 0.0f) }
                            };
                            ComPtr<ID2D1GradientStopCollection> gsc;
                            ComPtr<ID2D1RadialGradientBrush> rgb;
                            if (SUCCEEDED(d2dCtx->CreateGradientStopCollection(stops, 2, &gsc)) &&
                                SUCCEEDED(d2dCtx->CreateRadialGradientBrush(D2D1::RadialGradientBrushProperties(D2D1::Point2F(cx, cy), D2D1::Point2F(0, 0), rad, rad), gsc.Get(), &rgb))) {
                                d2dCtx->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx, cy), rad, rad), rgb.Get());
                            }
                        }
                    }
                }

                // Vector cursor
                if (job.cursorShow && fr.cursorVisible && fr.cursorAlpha > 0.01f) {
                    float cx = videoX + fr.cursorX * videoW;
                    float cy = videoY + fr.cursorY * videoH;
                    drawD2DCursor(d2dCtx.Get(), d2dFactory.Get(), brushA.Get(),
                        cursorArrowGeom.Get(), roundStroke.Get(),
                        cx, cy, job.cursorStyle, job.cursorSize * scaleUnit,
                        fr.cursorSway, fr.cursorBounce, fr.cursorAlpha, job.spotlightHalo, W, H);
                }

                if (pushedClip) d2dCtx->PopLayer();
                d2dCtx->SetTransform(D2D1::Matrix3x2F::Identity());
                d2dCtx->EndDraw();
                restoreD3DState();
            }
        }

        // ── Pass 3: Blur Annotations (HLSL VRAM Snapshot Blur) ──
        if (hasAnyBlurAnn && snapTex && snapSrv) {
            bool copiedSnap = false;
            for (const auto& ann : job.annotations) {
                if (ann.type != 0 || fr.tMs < ann.startMs || fr.tMs > ann.endMs) continue;
                if (!copiedSnap) {
                    ID3D11RenderTargetView* nr = nullptr;
                    ctx->OMSetRenderTargets(1, &nr, nullptr);
                    ctx->CopyResource(snapTex.Get(), canvasTex.Get());
                    restoreD3DState();
                    ctx->OMSetBlendState(alphaBlend.Get(), blendFactor, 0xFFFFFFFF);
                    ctx->PSSetShader(blurPs.Get(), nullptr, 0);
                    copiedSnap = true;
                }
                float blurAnnAlpha = computeAnnotationFadeAlpha(ann.startMs, ann.endMs, fr.tMs);
                if (blurAnnAlpha <= 0.01f) continue;
                D3D11_MAPPED_SUBRESOURCE mapped = {};
                if (SUCCEEDED(ctx->Map(blurCb.Get(), 0, D3D11_MAP_WRITE_DISCARD, 0, &mapped))) {
                    BlurAnnCB* cb = (BlurAnnCB*)mapped.pData;
                    cb->outDims[0] = W; cb->outDims[1] = H; cb->outDims[2] = scaleUnit;
                    cb->outDims[3] = std::max(6.0f, std::round(ann.blurStrength * scaleUnit));
                    cb->boxRect[0] = ann.x * W; cb->boxRect[1] = ann.y * H;
                    cb->boxRect[2] = ann.w * W; cb->boxRect[3] = ann.h * H;
                    cb->radiusW[0] = 10.0f * scaleUnit;
                    cb->radiusW[1] = std::max(1.0f, 1.5f * scaleUnit);
                    cb->radiusW[2] = blurAnnAlpha;
                    cb->radiusW[3] = 0.0f;
                    ctx->Unmap(blurCb.Get(), 0);
                }
                ID3D11ShaderResourceView* s = snapSrv.Get();
                ctx->PSSetConstantBuffers(0, 1, blurCb.GetAddressOf());
                ctx->PSSetShaderResources(0, 1, &s);
                ctx->Draw(3, 0);
                ID3D11ShaderResourceView* ns = nullptr;
                ctx->PSSetShaderResources(0, 1, &ns);
            }
        }

        // ── Pass 4: Webcam PiP / Split Overlay (HLSL) ──
        if (hasWebcamFrame && (fr.webcamLayout == 1 || fr.webcamLayout == 2)) {
            float vw = (float)std::max(1u, webcamDec.srcW);
            float vh = (float)std::max(1u, webcamDec.srcH);
            float reactFactor = (job.webcamReactToZoom && fr.zoomScale > 1.05f)
                ? std::max(0.72f, 1.0f / std::sqrt(fr.zoomScale))
                : 1.0f;
            float boxW = W * job.webcamSize * reactFactor;
            float boxH = (job.webcamRoundness > 0.85f) ? boxW : (boxW * vh / vw);
            float margin = 34.0f * scaleUnit;
            float bx = W - boxW - margin;
            float by = H - boxH - margin;

            if (fr.webcamLayout == 2) { // split
                boxW = W * 0.28f;
                boxH = std::max(64.0f, H - padPx * 2.0f);
                bx = W - boxW - padPx;
                by = padPx;
            } else {
                if (job.webcamCorner == 0) { bx = margin; by = H - boxH - margin; }
                else if (job.webcamCorner == 2) { bx = margin; by = margin; }
                else if (job.webcamCorner == 3) { bx = W - boxW - margin; by = margin; }
            }
            float wRad = (fr.webcamLayout == 2) ? cardRadius : (std::min(boxW, boxH) * 0.5f * job.webcamRoundness);

            ctx->OMSetBlendState(alphaBlend.Get(), blendFactor, 0xFFFFFFFF);
            ctx->PSSetShader(camPs.Get(), nullptr, 0);
            D3D11_MAPPED_SUBRESOURCE mapped = {};
            if (SUCCEEDED(ctx->Map(camCb.Get(), 0, D3D11_MAP_WRITE_DISCARD, 0, &mapped))) {
                WebcamCB* cb = (WebcamCB*)mapped.pData;
                cb->outDims[0] = W; cb->outDims[1] = H; cb->outDims[2] = scaleUnit;
                cb->outDims[3] = webcamDec.isRgbaStream ? 1.0f : 0.0f;
                cb->boxRect[0] = bx; cb->boxRect[1] = by; cb->boxRect[2] = boxW; cb->boxRect[3] = boxH;
                cb->srcParams[0] = vw / vh;
                cb->srcParams[1] = (float)webcamDec.srcW / (float)std::max(1u, webcamDec.texW);
                cb->srcParams[2] = (float)webcamDec.srcH / (float)std::max(1u, webcamDec.texH);
                cb->srcParams[3] = webcamDec.detectedBt601 ? 1.0f : 0.0f;
                cb->style0[0] = wRad;
                cb->style0[1] = job.webcamMirror ? 1.0f : 0.0f;
                cb->style0[2] = job.webcamShadow;
                cb->style0[3] = job.webcamBgBlur ? 1.0f : 0.0f;
                cb->borderCol[0] = job.webcamBorderColor.r;
                cb->borderCol[1] = job.webcamBorderColor.g;
                cb->borderCol[2] = job.webcamBorderColor.b;
                cb->borderCol[3] = job.webcamBorderColor.a;
                cb->borderW[0] = std::max(2.0f, 3.0f * scaleUnit);
                cb->borderW[1] = 1.0f;
                ctx->Unmap(camCb.Get(), 0);
            }
            ID3D11ShaderResourceView* srvs[3] = { webcamDec.srvY.Get(), webcamDec.srvUV.Get(), webcamDec.srvRgba.Get() };
            ctx->PSSetConstantBuffers(0, 1, camCb.GetAddressOf());
            ctx->PSSetShaderResources(0, 3, srvs);
            ctx->Draw(3, 0);
            ID3D11ShaderResourceView* nsrvs[3] = { nullptr, nullptr, nullptr };
            ctx->PSSetShaderResources(0, 3, nsrvs);
        }

        // Unbind RTV before D2D / VideoProcessor
        ID3D11RenderTargetView* nullRtv = nullptr;
        ctx->OMSetRenderTargets(1, &nullRtv, nullptr);

        // ── Pass 5: Screen-Space Direct2D (Text/Arrow Annotations, Keystroke HUD, Captions) ──
        if (d2dCtx && brushA && brushB && brushC) {
            bool anyTextArrow = false;
            for (const auto& a : job.annotations) {
                if (a.type != 0 && fr.tMs >= a.startMs && fr.tMs <= a.endMs) { anyTextArrow = true; break; }
            }
            bool anyKey = false;
            if (fr.webcamLayout != 3 && job.keyMode != 0) {
                for (const auto& k : job.keys) {
                    if (fr.srcMs >= k.tMs && fr.srcMs <= k.tMs + job.keyDurationMs && (job.keyMode == 2 || k.isShortcut)) {
                        anyKey = true; break;
                    }
                }
            }
            bool anyCap = false;
            if (job.capEnabled) {
                for (const auto& c : job.captions) {
                    if (fr.tMs >= c.startMs && fr.tMs <= c.endMs) { anyCap = true; break; }
                }
            }
            if (anyTextArrow || anyKey || anyCap) {
                d2dCtx->BeginDraw();
                d2dCtx->SetTransform(D2D1::Matrix3x2F::Identity());
                if (anyTextArrow) {
                    drawD2DTextAndArrowAnnotations(d2dCtx.Get(), d2dFactory.Get(), dwriteFactory.Get(),
                        brushA.Get(), roundStroke.Get(), job, fr.tMs, scaleUnit);
                }
                if (anyKey) {
                    drawD2DKeystrokeHud(d2dCtx.Get(), dwriteFactory.Get(), brushA.Get(), job, fr.srcMs, scaleUnit);
                }
                if (anyCap) {
                    drawD2DCaptions(d2dCtx.Get(), dwriteFactory.Get(), brushA.Get(), brushB.Get(), brushC.Get(),
                        job, fr.tMs, scaleUnit);
                }
                d2dCtx->EndDraw();
            }
        }

        // ── Pass 6: Hardware VideoProcessor BGRA -> NV12 Rec.709 into Refcount-Safe Ring Buffer ──
        int ringIdx = f % ringN;
        {
            int waitMs = 0;
            while (getRefCount(outNv12Ring[ringIdx].Get()) > ringBaseRef[ringIdx]) {
                if (waitMs >= 4000) {
                    fprintf(stderr, "ERROR: Encoder surface busy at frame %d\n", f);
                    return 18;
                }
                Sleep(1);
                ++waitMs;
            }
        }
        D3D11_VIDEO_PROCESSOR_STREAM stream = {};
        stream.Enable = TRUE;
        stream.pInputSurface = vpInView.Get();
        HRESULT blt = vctx->VideoProcessorBlt(vp.Get(), vpOutViews[ringIdx].Get(), (UINT)f, 1, &stream);
        if (FAILED(blt)) {
            fprintf(stderr, "ERROR: VideoProcessorBlt failed at frame %d (hr=0x%08X)\n", f, (unsigned)blt);
            return 18;
        }
        ctx->End(frameReady[ringIdx].Get());
        ctx->Flush();
        pendingEnc.push_back({ f, ringIdx });

        if (pendingEnc.size() >= deferEncFrames) {
            PendingEncFrame pf = pendingEnc.front();
            pendingEnc.pop_front();
            int subRc = submitReadyFrame(pf);
            if (subRc != 0) return subRc;
        }

        if (f % 30 == 0 || f == totalFrames - 1) {
            double wall = std::chrono::duration<double>(std::chrono::steady_clock::now() - tStart).count();
            double renSec = (double)(f + 1) / (double)job.fps;
            double spd = renSec / std::max(0.05, wall);
            fprintf(stderr, "PROGRESS|%d|%d|%.2f|%.2f|%.1f\n", f + 1, totalFrames, renSec, spd, spd * job.fps);
            fflush(stderr);
        }
    }

    while (!pendingEnc.empty()) {
        PendingEncFrame pf = pendingEnc.front();
        pendingEnc.pop_front();
        int subRc = submitReadyFrame(pf);
        if (subRc != 0) return subRc;
    }

    screenDec.close();
    webcamDec.close();
    HRESULT fhr = writer->Finalize();
    if (FAILED(fhr)) {
        fprintf(stderr, "ERROR: SinkWriter Finalize failed (hr=0x%08X)\n", (unsigned)fhr);
        return 20;
    }

    double totalWall = std::chrono::duration<double>(std::chrono::steady_clock::now() - tStart).count();
    fprintf(stderr, "DONE|%.2f|%.2fx|%.1ffps\n", totalWall, totalDurSec / std::max(0.05, totalWall), (double)totalFrames / std::max(0.05, totalWall));
    fflush(stderr);
    return 0;
}

int main(int argc, char** argv) {
    if (argc < 2) {
        fprintf(stderr, "Usage: recordme-gpu-render.exe <manifest.rmrender>\n");
        return 1;
    }

    RenderJob job;
    if (!loadRenderManifest(argv[1], job)) {
        fprintf(stderr, "ERROR: Failed to load render manifest: %s\n", argv[1]);
        return 2;
    }

    timeBeginPeriod(1);
    CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    MFStartup(MF_VERSION);
    int rc = runRender(job);
    MFShutdown();
    CoUninitialize();
    timeEndPeriod(1);
    return rc;
}
