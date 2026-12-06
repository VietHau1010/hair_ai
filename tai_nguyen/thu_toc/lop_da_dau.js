const CHE_VIEN_TOC = `
    let segmenter;
    let buffer;
    let nenTruoc;

    function gopNenDaThay(data, toc, pose, n) {
        const c = 144, d = Math.max(1, Math.round(c * pose.h / pose.w));
        if (!nenTruoc || nenTruoc.w !== pose.w || nenTruoc.h !== pose.h || nenTruoc.id !== pose.id) {
            nenTruoc = {w:pose.w, h:pose.h, id:pose.id,
                mau:new Uint8ClampedArray(c*d*3), soLan:new Uint8Array(c*d),
                thoiGian:new Float64Array(c*d)};
        }
        const nen = nenTruoc;
        const viTri = new Int32Array(n*n);
        const moi = new Map();
        for (let i = 0; i < viTri.length; i++) {
            const a = pose.trai + (i%n+.5)*pose.canh/n;
            const b = pose.tren + (Math.floor(i/n)+.5)*pose.canh/n;
            const k = Math.min(c-1,Math.floor(a*c/pose.w)) + Math.min(d-1,Math.floor(b*d/pose.h))*c;
            viTri[i] = k;
            // Lấy nền nhìn thấy ổn định ở ngoài vùng mặt và tóc, ngay trong trình duyệt.
            if (toc[i] || Math.hypot((a-pose.giuaDau)/.78, (b-pose.y+.2*pose.rong)/1.05) < pose.rong
                    || (b > pose.y && Math.abs(a-pose.giuaDau) < pose.rong*.95)) continue;
            moi.set(k,i);
        }
        for (const [k,i] of moi) {
            const a = k*3, b = i*4;
            const lech = Math.abs(nen.mau[a]-data[b]) + Math.abs(nen.mau[a+1]-data[b+1]) + Math.abs(nen.mau[a+2]-data[b+2]);
            const tiep = nen.soLan[k] && pose.t-nen.thoiGian[k]<1000 && lech<32;
            nen.soLan[k] = tiep ? Math.min(8,nen.soLan[k]+1) : 1;
            nen.thoiGian[k] = pose.t;
            for (let l = 0; l < 3; l++) nen.mau[a+l] = tiep ? .70*nen.mau[a+l]+.30*data[b+l] : data[b+l];
        }
        return {nen,viTri};
    }

    function phucHoiNen(frame, mask, pose) {
        const { data, width: n } = frame;
        const size = n * n;
        const toc = new Uint8Array(size);
        const viecCanLam = new Uint16Array(size);
        let doDaiHangDoi = 0;

        // Giữ các vùng tóc nối với đầu đang theo dõi, kể cả các lọn dài.
        for (let i = 0; i < size; i++) {
            if (mask[i] <= .55) continue;
            const x = pose.trai + (i % n + .5) * pose.canh / n;
            const y = pose.tren + (Math.floor(i / n) + .5) * pose.canh / n;
            if (Math.hypot((x - pose.giuaDau) / 1.20, y - pose.y + .25 * pose.rong) > pose.rong) continue;
            toc[i] = 1;
            viecCanLam[doDaiHangDoi++] = i;
        }
        for (let q = 0; q < doDaiHangDoi; q++) {
            const i = viecCanLam[q];
            const x = i % n, y = Math.floor(i / n);
            for (const j of [x ? i-1 : -1, x < n-1 ? i+1 : -1, y ? i-n : -1, y < n-1 ? i+n : -1]) {
                if (j < 0 || toc[j] || mask[j] < .17) continue;
                toc[j] = 1;
                viecCanLam[doDaiHangDoi++] = j;
            }
        }

        const patch = new Uint8ClampedArray(data.length);
        const matNa = new Uint8ClampedArray(data.length);
        if (!doDaiHangDoi) return {pixels:patch, matNa, tam:null};

        // Nền đã nhìn thấy khi đầu di chuyển ưu tiên hơn màu pha từ vùng lân cận.
        const {nen,viTri} = gopNenDaThay(data,toc,pose,n);
        const tang = [];
        let rong = n;
        let mau = new Float32Array(size * 4);
        let dem = 0, px = 0, py = 0;
        for (let i = 0; i < size; i++) {
            const x = i % n, y = Math.floor(i / n), k = i * 4;
            if (toc[i] && mask[i] > .62) {
                dem++; px += x; py += y;
            }
            const satToc = toc[i] || (x && toc[i-1]) || (x < n-1 && toc[i+1])
                || (y && toc[i-n]) || (y < n-1 && toc[i+n])
                || (x > 1 && toc[i-2]) || (x < n-2 && toc[i+2])
                || (y > 1 && toc[i-2*n]) || (y < n-2 && toc[i+2*n]);
            const dx = pose.trai + (x + .5) * pose.canh / n - pose.giuaDau;
            const dy = pose.tren + (y + .5) * pose.canh / n - pose.y;
            const trongMat = dy > pose.rong*.04 && dy < pose.rong*.97 && Math.abs(dx) < pose.rong*.39;
            const j = viTri[i];
            const coNen = satToc && !trongMat && nen.soLan[j] >= 3 && pose.t-nen.thoiGian[j] < 2800;
            const w = coNen ? .85 : satToc ? 0 : trongMat ? .025 : 1;
            for (let c = 0; c < 3; c++) mau[k+c] = (coNen ? nen.mau[j*3+c] : data[k+c])*w;
            mau[k+3] = w;
        }

        while (rong > 1) {
            tang.push({rong, mau});
            const nho = Math.ceil(rong / 2);
            const thuGon = new Float32Array(nho * nho * 4);
            for (let y = 0; y < rong; y++) {
                for (let x = 0; x < rong; x++) {
                    const cu = (y * rong + x) * 4;
                    const moi = (Math.floor(y/2) * nho + Math.floor(x/2)) * 4;
                    for (let c = 0; c < 4; c++) thuGon[moi+c] += mau[cu+c] * .25;
                }
            }
            rong = nho;
            mau = thuGon;
        }

        const goc = mau[3] || 1;
        let daPha = new Float32Array([mau[0]/goc, mau[1]/goc, mau[2]/goc]);
        let nho = 1;
        for (let l = tang.length - 1; l >= 0; l--) {
            const {rong, mau} = tang[l];
            const moi = new Float32Array(rong * rong * 3);
            for (let y = 0; y < rong; y++) {
                const b = Math.max(0,Math.min(nho - 1,(y + .5)/2 - .5));
                const y0 = Math.floor(b), y1 = Math.min(y0 + 1, nho - 1), v = b - y0;
                for (let x = 0; x < rong; x++) {
                    const a = Math.max(0,Math.min(nho - 1,(x + .5)/2 - .5));
                    const x0 = Math.floor(a), x1 = Math.min(x0 + 1, nho - 1), u = a - x0;
                    const k = (y * rong + x) * 4;
                    const w = mau[k+3];
                    for (let c = 0; c < 3; c++) {
                        const tren = daPha[(y0*nho+x0)*3+c]*(1-u)+daPha[(y0*nho+x1)*3+c]*u;
                        const duoi = daPha[(y1*nho+x0)*3+c]*(1-u)+daPha[(y1*nho+x1)*3+c]*u;
                        moi[(y*rong+x)*3+c] = mau[k+c] + (1-w)*(tren*(1-v)+duoi*v);
                    }
                }
            }
            daPha = moi;
            nho = rong;
        }

        for (let i = 0; i < size; i++) {
            const x = i % n, y = Math.floor(i/n);
            const ke = (x && toc[i-1]) || (x < n-1 && toc[i+1])
                || (y && toc[i-n]) || (y < n-1 && toc[i+n])
                || (x && y && toc[i-n-1]) || (x < n-1 && y && toc[i-n+1])
                || (x && y < n-1 && toc[i+n-1]) || (x < n-1 && y < n-1 && toc[i+n+1]);
            const gan = (x > 1 && toc[i-2]) || (x < n-2 && toc[i+2])
                || (y > 1 && toc[i-2*n]) || (y < n-2 && toc[i+2*n]);
            if (!toc[i] && !ke && !gan) continue;
            const mep = Math.min(1, Math.min(x,y,n-1-x,n-1-y)/5);
            const k = i * 4;
            // Đệm nhẹ ngoài đường tóc để gỡ quầng đen, tránh kéo màu lên vùng tay/da.
            const da = pose.mau;
            const laMauDa = Math.abs((data[k]-data[k+1])-(da[0]-da[1])) < 10
                && Math.abs((data[k+1]-data[k+2])-(da[1]-da[2])) < 9
                && Math.abs(data[k]-da[0]) < 45;
            const sangHonDa = data[k]*.30 + data[k+1]*.59 + data[k+2]*.11
                > da[0]*.30 + da[1]*.59 + da[2]*.11 - 9;
            // Không trải nền lên bàn tay trong vùng phân đoạn còn lẫn da và tóc.
            const tinDa = laMauDa && sangHonDa ? Math.max(0,1-(mask[i]-.20)/.48) : 0;
            const alphaToc = toc[i] ? Math.min(1,Math.max(.22,(mask[i]-.115)/.32))*(1-tinDa) : 0;
            const alphaVien = laMauDa ? 0 : ke ? .48 : .19;
            for (let c = 0; c < 3; c++) patch[k+c] = daPha[i*3+c];
            patch[k+3] = Math.round(255 * mep * Math.max(alphaToc, alphaVien));
            matNa[k+3] = Math.round(255 * mep * alphaToc);
        }
        const tam = dem > 28 ? {
            x: pose.trai + (px/dem + .5) * pose.canh/n,
            y: pose.tren + (py/dem + .5) * pose.canh/n,
            dem
        } : null;
        return {pixels:patch, matNa, tam};
    }

    self.onmessage = async ({ data }) => {
        if (data.lib) {
            try {
                const { ImageSegmenter, FilesetResolver } = await import(data.lib);
                const vision = await FilesetResolver.forVisionTasks(data.wasm);
                segmenter = await ImageSegmenter.createFromOptions(vision, {
                    baseOptions: { modelAssetPath: data.model, delegate: "CPU" },
                    outputConfidenceMasks: true
                });
                buffer = new OffscreenCanvas(88, 88).getContext("2d", { willReadFrequently: true });
                self.postMessage({ sanSang: true });
            } catch {
                self.postMessage({ loi: true });
            }
            return;
        }
        const { anh, duLieu } = data;
        try {
            const n = buffer.canvas.width;
            segmenter.segment(anh, kq => {
                const hair = kq.confidenceMasks?.[1];
                if (!hair) return;
                const goc = hair.getAsFloat32Array();
                const mask = new Float32Array(n * n);
                for (let y = 0; y < n; y++) {
                    const dong = Math.min(hair.height - 1, Math.floor((y + .5) * hair.height / n));
                    for (let x = 0; x < n; x++) {
                        mask[y * n + x] = goc[dong * hair.width + Math.min(hair.width - 1, Math.floor((x + .5) * hair.width / n))];
                    }
                }
                buffer.drawImage(anh, 0, 0, n, n);
                const {pixels,matNa,tam} = phucHoiNen(buffer.getImageData(0, 0, n, n), mask, duLieu);
                self.postMessage({ pixels, matNa, tam, n, duLieu }, [pixels.buffer,matNa.buffer]);
            });
            self.postMessage({ xong: true });
        } catch {
            self.postMessage({ loi: true });
        } finally {
            anh.close();
        }
    };
`;

const gioiHan = (n, min, max) => Math.min(max, Math.max(min, n));
const GIU_MAT = 510;
const MO_DAN = 315;
const MAU_DAU_MAC_DINH = [171, 128, 109];

const MOC_CAN = [
    [10, 0, 8.261778, 4.481535, 3],
    [33, -4.45, 2.66, 3.17, 2],
    [263, 4.45, 2.66, 3.17, 2],
    [234, -7.66, .67, -2.44, .8],
    [454, 7.66, .67, -2.44, .8],
    [151, 0, 6.55, 5.03, 2],
    [152, 0, -9.40, 4.26, 1.6],
    [1, 0, -1.13, 7.48, 1.4],
    [127, -7.74, 2.36, -2.01, .8],
    [356, 7.74, 2.36, -2.01, .8],
];

function hanXoay(data) {
    if (data?.length !== 16) return null;
    const theoCot = Math.abs(data[14]) > Math.abs(data[11]);
    const mat = theoCot
        ? [data[0], data[4], data[8], data[1], data[5], data[9], data[2], data[6], data[10]]
        : [data[0], data[1], data[2], data[4], data[5], data[6], data[8], data[9], data[10]];
    return mat.every(Number.isFinite) ? mat : null;
}

function canDau(tr, w, h) {
    const p = tr.pts;
    const R = hanXoay(tr.maTran);
    if (!R || !p?.[454] || !p[10]) return null;
    let sum = 0, x3 = 0, y3 = 0, x2 = 0, y2 = 0;
    const cap = [];
    for (const [i, x, y, z, trong] of MOC_CAN) {
        if (!p[i]) continue;
        const a = R[0] * x + R[1] * y + R[2] * z;
        const b = R[3] * x + R[4] * y + R[5] * z;
        const px = p[i].x * w, py = p[i].y * h;
        if (![a,b,px,py].every(Number.isFinite)) continue;
        cap.push([a,b,px,py,trong]);
        sum += trong;
        x3 += a * trong; y3 += b * trong; x2 += px * trong; y2 += py * trong;
    }
    if (cap.length < 6) return null;
    x3 /= sum; y3 /= sum; x2 /= sum; y2 /= sum;
    let tx = 0, ty = 0, bx = 0, by = 0;
    for (const [a,b,px,py,n] of cap) {
        tx += n * (a - x3) * (px - x2);
        ty += n * (b - y3) * (y2 - py);
        bx += n * (a - x3) ** 2;
        by += n * (b - y3) ** 2;
    }
    const sx = tx / bx;
    const sy = ty / by;
    if (!Number.isFinite(sx) || !Number.isFinite(sy) || sx < .75 || sy < .75 || sx > 150 || sy > 150) return null;
    const x = p[10].x * w, y = p[10].y * h;
    const A = MOC_CAN[0];
    // Gắn sát trán theo landmark thực để viền đầu 3D không trôi khỏi mặt.
    const px = x - sx * (R[1] * A[2] + R[2] * A[3]);
    const py = y + sy * (R[4] * A[2] + R[5] * A[3]);
    const span = (a,b) => p[a] && p[b]
        ? Math.hypot((p[a].x-p[b].x)*w,(p[a].y-p[b].y)*h) : 0;
    const ngang = span(234,454);
    const thaiDuong = span(54,284);
    const trai = span(10,152);
    const phong = Math.abs(R[2]) < .63 && ngang > 12 && thaiDuong > 12
        ? gioiHan(thaiDuong / ngang, .66, .95) : null;
    const tron = phong === null ? null : gioiHan(1 + (phong-.82)*.67, .91, 1.09);
    const vom = phong === null || trai < 12 ? null : gioiHan(.56 + (trai/ngang - 1.14)*.22, .47, .64);
    return { x,y,px,py,sx,sy,R,g:tr.a.g,lech:tr.a.yaw,rong:sx * 15.4, tron, vom };
}

function doBam(dau, dich, lucDo, lucVe) {
    if (dau.lucDo !== lucDo) {
        const dt = gioiHan((lucDo-dau.lucDo)/1000,.016,.32);
        const vx = (dich.x-dau.xDo) / Math.max(1,dich.rong) / dt;
        const vy = (dich.y-dau.yDo) / Math.max(1,dich.rong) / dt;
        const vXoay = (dich.lech-dau.lechDo) / dt;
        const heSo = 1-Math.exp(-dt/.105);
        dau.vx += (vx-dau.vx)*heSo;
        dau.vy += (vy-dau.vy)*heSo;
        dau.vXoay += (vXoay-dau.vXoay)*heSo;
        dau.xDo=dich.x;
        dau.yDo=dich.y;
        dau.lechDo=dich.lech;
        dau.lucDo=lucDo;
    }
    const nhanh = Math.hypot(dau.vx,dau.vy) + Math.abs(dau.vXoay)*.37;
    const thoiHang = gioiHan(108/(1+2.6*nhanh),29,108);
    return 1-Math.exp(-gioiHan(lucVe-dau.tick,1,80)/thoiHang);
}

// Đường bao lấy theo tỉ lệ của nét tham chiếu: giữa ngang, nâng nhẹ rồi cụp ở thái dương phải.
const NET_TRAN = [
    [0,-.015], [.06,0], [.47,0], [.60,-.004],
    [.72,-.018], [.82,-.017], [.94,0], [1,.032]
];
const netTranGLSL = NET_TRAN.slice(1).map(([x,y], i) => {
    const [x0,y0] = NET_TRAN[i];
    const f = v => v.toFixed(4);
    return "if (u <= " + f(x) + ") return mix(" + f(y0) + "," + f(y)
        + ",smoothstep(" + f(x0) + "," + f(x) + ",u));";
}).join("\n");

function taoVe3D(cauHinh) {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl", {alpha:true,antialias:true,premultipliedAlpha:false});
    if (!gl) return { ve: () => false };
    const anhThat = document.createElement("canvas");
    anhThat.width = 320;
    const veAnhThat = anhThat.getContext("2d");

    const sourceVertex = `
        attribute vec3 vPos, vNormal;
        attribute vec2 vUV;
        uniform mat3 xoay;
        uniform vec2 tam, co, dangDau;
        varying vec3 viTri, phapTuyen;
        varying vec2 uv;
        void main() {
            viTri = vPos;
            phapTuyen = xoay * vNormal;
            uv = vUV;
            // Biến dạng liên tục quanh chân tóc để vòm thấp nhưng không bẹt ở góc.
            vec3 dauThap = vPos;
            float trenTran = max(vPos.y - 7.8, 0.0);
            dauThap.y -= (1.0-dangDau.y) * trenTran * trenTran / (trenTran+1.25);
            float bo = smoothstep(8.0,14.6,vPos.y);
            dauThap.x *= 1.0 + (dangDau.x-1.0)*smoothstep(5.1,9.3,vPos.y) - .13*bo;
            dauThap.z = mix(vPos.z, -1.25, .075*bo);
            vec3 p = xoay * dauThap;
            gl_Position = vec4(tam + p.xy * co, -p.z / 45.0, 1.0);
        }
    `;
    const sourceFragment = `
        precision mediump float;
        uniform sampler2D vanDa, anhCamera;
        uniform vec3 daTrai, daGiua, daPhai;
        uniform vec2 khung;
        uniform vec3 duongTran, trucTran;
        uniform float tiLeNet;
        uniform float doMo, quaySau, coAnh;
        varying vec3 viTri, phapTuyen;
        varying vec2 uv;
        float sang(vec3 c) { return dot(c, vec3(.299,.587,.114)); }
        float netTran(float u) {
            ${netTranGLSL}
            return .032;
        }
        vec3 mauDaSatMep(vec3 c, vec3 mau) { return mau + clamp(c-mau,vec3(-.06),vec3(.06)); }
        void main() {
            float canh = smoothstep(3.3, 7.0, abs(viTri.x));
            float sau = 1.0 - smoothstep(-2.5, 2.2, viTri.z);
            float chan = 4.55 + canh * .34 - sau * .26 - quaySau * sau * 8.8;
            float alpha = smoothstep(chan, chan + 1.96, viTri.y);
            if(alpha < .012) discard;
            float pixel = sang(texture2D(vanDa, uv).rgb);
            float gan = .25 * (sang(texture2D(vanDa, uv + vec2(.018,0.0)).rgb)
                + sang(texture2D(vanDa, uv - vec2(.018,0.0)).rgb)
                + sang(texture2D(vanDa, uv + vec2(0.0,.018)).rgb)
                + sang(texture2D(vanDa, uv - vec2(0.0,.018)).rgb));
            vec3 n = normalize(phapTuyen);
            // Mờ dần ở góc tiếp tuyến của hộp sọ để tránh đường cắt cứng.
            alpha *= smoothstep(.015,.23,abs(n.z));
            float huong = smoothstep(-7.4,7.4,viTri.x);
            vec3 mau = mix(mix(daTrai,daGiua,smoothstep(0.0,.53,huong)),
                daPhai,smoothstep(.47,1.0,huong));
            float benTren = smoothstep(6.6,13.0,viTri.y);
            float sang3D = mix(1.0, .88 + .16 * clamp(dot(n, normalize(vec3(-.26,.50,.91))),0.0,1.0),benTren);
            vec3 da = mau*sang3D + vec3(clamp((pixel-gan)*.26,-.03,.03)*benTren);
            vec2 toaDo = vec2(gl_FragCoord.x/khung.x, 1.0-gl_FragCoord.y/khung.y);
            float uTran = clamp(dot(toaDo,trucTran.xy)-trucTran.z,0.0,1.0);
            float leTran = dot(toaDo,duongTran.xy)-duongTran.z-netTran(uTran)*tiLeNet;
            alpha *= mix(1.0-smoothstep(-.65,.70,leTran),1.0,quaySau);
            vec3 that = texture2D(anhCamera,toaDo).rgb;
            float chenh = sang(that) - sang(mau);
            float ganMauDa = (1.0-smoothstep(.075,.20,length(that-mau))) * smoothstep(-.105,-.047,chenh);
            float tronTran = (1.0-smoothstep(5.0,6.75,viTri.y)) * (1.0-sau*.9) * (1.0-quaySau);
            // Chỉ lấy lại chi tiết da ngay sát chân trán, không đưa đường chân tóc cũ vào ảnh mới.
            da = mix(da, mauDaSatMep(that,mau), tronTran * ganMauDa * coAnh * .64);
            gl_FragColor = vec4(clamp(da,0.0,1.0), alpha * doMo);
        }
    `;

    let veKhung = () => false;
    function shader(type, source) {
        const s = gl.createShader(type);
        gl.shaderSource(s,source);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
        return s;
    }
    async function nap() {
        const image = new Image();
        image.src = cauHinh.anhDa;
        const [data] = await Promise.all([
            fetch(cauHinh.luoi).then(r => {
                if (!r.ok) throw Error("Không tải được lưới đầu 3D");
                return r.arrayBuffer();
            }),
            image.decode()
        ]);
        const h = new DataView(data);
        if (h.getUint32(0) !== 0x484c5333) throw Error("Lưới đầu 3D không hợp lệ");
        const vertices = h.getUint32(4,true), indices = h.getUint32(8,true);
        if (12 + vertices * 32 + indices * 2 !== data.byteLength) throw Error("Thiếu dữ liệu lưới đầu 3D");
        const program = gl.createProgram();
        gl.attachShader(program,shader(gl.VERTEX_SHADER,sourceVertex));
        gl.attachShader(program,shader(gl.FRAGMENT_SHADER,sourceFragment));
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
        gl.useProgram(program);
        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER,buf);
        gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data,12,vertices * 8),gl.STATIC_DRAW);
        for (const [name,size,off] of [["vPos",3,0],["vNormal",3,12],["vUV",2,24]]) {
            const a = gl.getAttribLocation(program,name);
            gl.enableVertexAttribArray(a);
            gl.vertexAttribPointer(a,size,gl.FLOAT,false,32,off);
        }
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(data,12+vertices*32,indices),gl.STATIC_DRAW);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,image);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.CULL_FACE);
        const u = Object.fromEntries(["xoay","tam","co","dangDau","daTrai","daGiua","daPhai","khung",
            "doMo","quaySau","vanDa","anhCamera","coAnh","duongTran","trucTran","tiLeNet"].map(t=>[t,gl.getUniformLocation(program,t)]));
        const texCamera = gl.createTexture();
        gl.uniform1i(u.vanDa,0);
        gl.uniform1i(u.anhCamera,1);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D,texCamera);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,1,1,0,gl.RGB,gl.UNSIGNED_BYTE,new Uint8Array([0,0,0]));
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
        let khungCu = -1;
        let coAnh = 0;
        veKhung = (w, h, dau, bangDa, mo, video) => {
            if (gl.isContextLost()) return false;
            const n = Math.min(1,800/Math.max(w,h));
            const rw = Math.round(w*n), rh = Math.round(h*n);
            if (canvas.width!==rw || canvas.height!==rh) {
                canvas.width=rw;canvas.height=rh;gl.viewport(0,0,rw,rh);
            }
            const {R,px,py,sx,sy} = dau;
            gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
            gl.uniformMatrix3fv(u.xoay,false,[R[0],R[3],R[6],R[1],R[4],R[7],R[2],R[5],R[8]]);
            gl.uniform2f(u.tam,px*2/w-1,1-py*2/h);
            gl.uniform2f(u.co,2*sx/w,2*sy/h);
            gl.uniform2f(u.dangDau,dau.tron ?? 1,dau.vom ?? .56);
            gl.uniform2f(u.khung,rw,rh);
            for (const [i,t] of ["daTrai","daGiua","daPhai"].entries()) {
                gl.uniform3fv(u[t],bangDa[i].map(v => v/255));
            }
            if (veAnhThat && video.currentTime !== khungCu) {
                khungCu = video.currentTime;
                const caoAnh = Math.max(1,Math.round(anhThat.width*h/w));
                if (anhThat.height !== caoAnh) anhThat.height = caoAnh;
                veAnhThat.drawImage(video,0,0,anhThat.width,caoAnh);
                gl.activeTexture(gl.TEXTURE1);
                gl.bindTexture(gl.TEXTURE_2D,texCamera);
                gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,anhThat);
                coAnh = 1;
            }
            gl.uniform1f(u.coAnh,coAnh);
            gl.uniform1f(u.doMo,mo);
            gl.uniform1f(u.quaySau,dau.matSau || 0);
            if (dau.tran) {
                const [[x,y],[phaiX,phaiY]] = dau.tran;
                const dai = Math.max(1,Math.hypot(phaiX-x,phaiY-y));
                const dx = (phaiX-x)/dai, dy = (phaiY-y)/dai;
                const nx = -dy, ny = dx;
                const moVien = gioiHan(dau.rong*.034,3.5,8);
                gl.uniform3f(u.duongTran,nx*w/moVien,ny*h/moVien,(nx*x+ny*y)/moVien);
                gl.uniform3f(u.trucTran,dx*w/dai,dy*h/dai,(dx*x+dy*y)/dai);
                gl.uniform1f(u.tiLeNet,dai/moVien);
            } else {
                gl.uniform3f(u.duongTran,0,0,100);
                gl.uniform3f(u.trucTran,0,0,0);
                gl.uniform1f(u.tiLeNet,0);
            }
            gl.drawElements(gl.TRIANGLES,indices,gl.UNSIGNED_SHORT,0);
            return canvas;
        };
    }
    canvas.addEventListener("webglcontextlost", e => e.preventDefault());
    canvas.addEventListener("webglcontextrestored", () => nap().catch(() => { veKhung = () => false; }));
    nap().catch(() => { veKhung = () => false; });
    return { ve(...args) { return veKhung(...args); } };
}


const MAU_TRAN = [
    [[54,70,.70], [54,105,.74], [67,107,.69], [103,70,.78]],
    [[151,9,.53], [151,9,.77], [151,107,.48], [151,336,.48]],
    [[284,300,.70], [284,334,.74], [297,336,.69], [332,300,.78]],
];

function mauDa(layMau, video, tr, w, h) {
    const { pts: p } = tr;
    const nua = Math.max(2, Math.round(tr.a.d * .051));
    layMau.clearRect(0,0,12,1);
    let chiSo = 0;
    for (const nhom of MAU_TRAN) {
        for (const [a,b,f] of nhom) {
            const goc = p[a], dich = p[b];
            const i = chiSo++;
            if (!goc || !dich) continue;
            const x = (goc.x+(dich.x-goc.x)*f)*w;
            const y = (goc.y+(dich.y-goc.y)*f)*h;
            if (x < nua || y < nua || x > w-nua || y > h-nua) continue;
            layMau.drawImage(video,x-nua,y-nua,nua*2,nua*2,i,0,1,1);
        }
    }
    const m = layMau.getImageData(0,0,12,1).data;
    const sang = rgb => rgb[0]*.30+rgb[1]*.59+rgb[2]*.11;
    const doKhop = (a,b) => Math.abs((a[0]-a[1])-(b[0]-b[1])) + Math.abs((a[1]-a[2])-(b[1]-b[2]));
    const ds = [[],[],[]];
    for (let i = 0; i < 12; i++) {
        const rgb = [m[i*4],m[i*4+1],m[i*4+2]];
        const y = sang(rgb);
        if (m[i*4+3] && y > 24 && y < 250) ds[Math.floor(i/4)].push(rgb);
    }
    function trungBinhGiuDa(nhom) {
        if (!nhom.length) return null;
        const hop = [...nhom].sort((a,b)=>sang(a)-sang(b));
        const giua = hop[Math.floor(hop.length/2)];
        const quanh = hop.filter(rgb=>Math.abs(sang(rgb)-sang(giua))<28 && doKhop(rgb,giua)<27);
        return [0,1,2].map(i=>quanh.reduce((v,rgb)=>v+rgb[i],0)/quanh.length);
    }
    const giua = trungBinhGiuDa(ds[1]) || trungBinhGiuDa(ds.flat());
    if (!giua) return null;
    return ds.map((nhom,i) => {
        if (i===1) return giua;
        const v = trungBinhGiuDa(nhom.filter(rgb=>Math.abs(sang(rgb)-sang(giua))<55 && doKhop(rgb,giua)<35));
        return v ? v.map((n,k)=>gioiHan(n,giua[k]-36,giua[k]+36)) : giua;
    });
}

function mocTran(tr, w, h, daDau) {
    const top = [54,67,10,297,284];
    const {pts:p, a:{g}} = tr;
    if (![...top,70,300].every(i=>p[i] && Number.isFinite(p[i].x) && Number.isFinite(p[i].y))) return null;
    const cx = p[10].x*w, cy = p[10].y*h;
    const cos = Math.cos(g), sin = Math.sin(g);
    const ngang = i => (p[i].x*w-cx)*cos + (p[i].y*h-cy)*sin;
    const doc = i => -(p[i].x*w-cx)*sin + (p[i].y*h-cy)*cos;
    const giuaMay = (doc(70)+doc(300))*.5;
    const hang = gioiHan(giuaMay*.27,daDau.rong*.024,daDau.rong*.115);
    const trai = Math.min(ngang(54),ngang(70)) - daDau.rong*.028;
    const phai = Math.max(ngang(284),ngang(300)) + daDau.rong*.028;
    const diem = (u,v) => [cx+u*cos-v*sin,cy+u*sin+v*cos];

    return [diem(trai,hang),diem(phai,hang),...top.map(i=>[p[i].x*w,p[i].y*h])];
}

function veMienTran(ctx, moc, moPx) {
    const path = new Path2D();
    const [trai,phai,...dinh] = moc;
    const dx = phai[0]-trai[0], dy = phai[1]-trai[1];
    const diem = (u,v)=>[trai[0]+dx*u-dy*v,trai[1]+dy*u+dx*v];
    const diemGiua = (a,b)=>[(a[0]+b[0])/2,(a[1]+b[1])/2];
    path.moveTo(...diem(...NET_TRAN[0]));
    for(let i=1;i<dinh.length;i++){
        path.quadraticCurveTo(...dinh[i-1],...diemGiua(dinh[i-1],dinh[i]));
    }
    path.quadraticCurveTo(...dinh[dinh.length-1],...diem(...NET_TRAN[NET_TRAN.length-1]));
    for(let i=NET_TRAN.length-1;i>0;i--){
        const [u,v]=NET_TRAN[i], [q,r]=NET_TRAN[i-1];
        const doDai=(u-q)/3;
        path.bezierCurveTo(...diem(u-doDai,v),...diem(q+doDai,r),...diem(q,r));
    }
    path.closePath();
    ctx.save();
    ctx.filter = "blur(" + moPx + "px)";
    ctx.fillStyle = "#fff";
    ctx.fill(path);
    ctx.restore();
}

export function taoLopDaDau(cauHinh) {
    const mauCanvas = document.createElement("canvas");
    mauCanvas.width = 12;
    mauCanvas.height = 1;
    const layMau = mauCanvas.getContext("2d", { willReadFrequently: true });
    const ve3D = taoVe3D(cauHinh);
    const matNaCanvas = document.createElement("canvas");
    const veMatNa = matNaCanvas.getContext("2d");
    const tocCanvas = document.createElement("canvas");
    const veToc = tocCanvas.getContext("2d");
    const lopGhep = document.createElement("canvas");
    const veLopGhep = lopGhep.getContext("2d");
    const hopMat = document.createElement("canvas");
    const veHopMat = hopMat.getContext("2d");
    const nenCu = document.createElement("canvas"), tocCu = document.createElement("canvas");
    const veNenCu = nenCu.getContext("2d"), veTocCu = tocCu.getContext("2d");
    let phaTruoc = null, lucNhan = -Infinity;
    let dungWorker, daKhoiDong = false, sanSang = false, dangXuLy = false;
    let dau, viTriMatNa, lanGui = -Infinity, daKhoaMau = -Infinity;
    let bangDa = [MAU_DAU_MAC_DINH,MAU_DAU_MAC_DINH,MAU_DAU_MAC_DINH];
    let chieuRong = 0, chieuCao = 0;
    let nhip = 245, tamToc, mocTocDau;
    let doHop = 0, lanPha = -Infinity;
    let ngayCoToc = -Infinity;

    function tatWorker() {
        dungWorker?.terminate();
        dungWorker = null;
        sanSang = dangXuLy = false;
        viTriMatNa = phaTruoc = tamToc = mocTocDau = null;
        ngayCoToc = -Infinity;
    }

    function batWorker() {
        if (daKhoiDong || !veMatNa || !veToc || !veLopGhep || !veHopMat || !veNenCu || !veTocCu || typeof Worker !== "function" || typeof OffscreenCanvas !== "function") return;
        daKhoiDong = true;
        const url = URL.createObjectURL(new Blob([CHE_VIEN_TOC], { type: "text/javascript" }));
        try {
            dungWorker = new Worker(url);
            dungWorker.onmessage = ({ data }) => {
                if (data.loi) {
                    tatWorker();
                } else if (data.sanSang) {
                    sanSang = true;
                } else if (data.xong) {
                    dangXuLy = false;
                    nhip = Math.max(245, (performance.now() - lanGui) * 1.16);
                } else if (data.pixels && dau?.id === data.duLieu.id && data.duLieu.w === chieuRong && data.duLieu.h === chieuCao) {
                    // Bỏ kết quả phân vùng rỗng hoặc lệch đầu do khung hình thiếu nét.
                    if (!data.tam || Math.hypot(data.tam.x - data.duLieu.x, data.tam.y - data.duLieu.y) >= data.duLieu.rong * .80) return;
                    if (viTriMatNa && data.duLieu.t-viTriMatNa.t < 1500) {
                        phaTruoc = viTriMatNa;
                        nenCu.width = tocCu.width = matNaCanvas.width;
                        nenCu.height = tocCu.height = matNaCanvas.height;
                        veNenCu.drawImage(matNaCanvas,0,0);
                        veTocCu.drawImage(tocCanvas,0,0);
                    } else {
                        phaTruoc = null;
                    }
                    lucNhan = performance.now();
                    if (matNaCanvas.width !== data.n || matNaCanvas.height !== data.n) {
                        matNaCanvas.width = matNaCanvas.height = data.n;
                        tocCanvas.width = tocCanvas.height = data.n;
                    }
                    veMatNa.putImageData(new ImageData(data.pixels, data.n, data.n), 0, 0);
                    veToc.putImageData(new ImageData(data.matNa, data.n, data.n), 0, 0);
                    viTriMatNa = data.duLieu;
                    tamToc = data.tam;
                    ngayCoToc = data.duLieu.t;
                }
            };
            dungWorker.onerror = tatWorker;
            dungWorker.postMessage(cauHinh);
        } catch {
            tatWorker();
        } finally {
            URL.revokeObjectURL(url);
        }
    }

    function xinMatNa(video, t, w, h) {
        if (!sanSang || dangXuLy || t - lanGui < nhip || typeof createImageBitmap !== "function") return;
        const { x, y, rong, id, g, lech, R, px, sx } = dau;
        const giuaDau = px + sx*(R[1]*8.0 + R[2]*-2.8);
        const canh = Math.floor(Math.min(rong * 2.68, w, h));
        if (canh < 40) return;
        const trai = Math.floor(gioiHan(giuaDau - canh / 2, 0, w - canh));
        const tren = Math.floor(gioiHan(y - .55 * canh, 0, h - canh));
        const tab = dungWorker;
        const duLieu = { x, y, rong, id, g, lech, trai, tren, canh, t, w, h, giuaDau, mau:bangDa[1] };
        dangXuLy = true;
        lanGui = t;
        createImageBitmap(video, trai, tren, canh, canh, { resizeWidth: 256, resizeHeight: 256 })
            .then(anh => {
                if (tab !== dungWorker) {
                    anh.close();
                    return;
                }
                try {
                    tab.postMessage({ anh, duLieu }, [anh]);
                } catch {
                    anh.close();
                    tatWorker();
                }
            }).catch(() => { if (tab === dungWorker) dangXuLy = false; });
    }

    function ve(ctx, video, tracks, approved, t, hienDaDau, giuMat = GIU_MAT) {
        const w = video.videoWidth, h = video.videoHeight;
        if (w !== chieuRong || h !== chieuCao) {
            chieuRong = w;
            chieuCao = h;
            dau = viTriMatNa = phaTruoc = tamToc = mocTocDau = null;
            doHop = 0;
            ngayCoToc = -Infinity;
        }

        const dangTheo = tracks.find(x => x.id === dau?.id);
        const chon = tracks.find(x => x.id === approved) || dangTheo ||
            ((!dau || t - dau.last > 220) ? tracks.reduce((tot, tr) => (!tot || tr.a.d > tot.a.d) ? tr : tot, null) : null);
        const dich = chon && canDau(chon, w, h);
        const tranMoi = dich && mocTran(chon,w,h,dich);
        if (dich && dau?.id !== chon.id) {
            dau = { ...dich, tron:dich.tron ?? 1, vom:dich.vom ?? .56,
                tran:tranMoi, id:chon.id, last:chon.last, tick:t, matSau:0,
                xDo:dich.x, yDo:dich.y, lechDo:dich.lech, lucDo:chon.last, vx:0, vy:0, vXoay:0 };
            viTriMatNa = phaTruoc = tamToc = mocTocDau = null;
            ngayCoToc = -Infinity;
            daKhoaMau = -Infinity;
            bangDa = [MAU_DAU_MAC_DINH,MAU_DAU_MAC_DINH,MAU_DAU_MAC_DINH];
            doHop = 0;
            lanPha = -Infinity;
        } else if (dich) {
            const a = doBam(dau,dich,chon.last,t);
            for (const k of ["x", "y", "px", "py", "sx", "sy", "rong", "lech"]) {
                dau[k] += (dich[k] - dau[k]) * a;
            }
            const moHinh = 1 - Math.exp(-gioiHan(t-dau.tick,1,80)/190);
            if (dich.tron !== null) dau.tron += (dich.tron-dau.tron)*moHinh;
            if (dich.vom !== null) dau.vom += (dich.vom-dau.vom)*moHinh;
            if (tranMoi) {
                dau.tran = !dau.tran || dau.matSau > .12 ? tranMoi
                    : dau.tran.map((q,i)=>q.map((v,k)=>v+(tranMoi[i][k]-v)*a));
            }
            dau.R = dau.matSau > .12 ? dich.R : dau.R.map((v, i) => v + (dich.R[i] - v) * a);
            dau.matSau = 0;
            if (tamToc && t - ngayCoToc < 380) mocTocDau = tamToc;
            const dg = dich.g - dau.g;
            dau.g += Math.atan2(Math.sin(dg), Math.cos(dg)) * a;
            dau.last = chon.last;
            dau.tick = t;
        }
        const duoiToc = !dich && dau && mocTocDau && tamToc
            && t - ngayCoToc < 760 && t - dau.last < 9000
            && ((Math.abs(dau.R[2]) > .42 && Math.abs(dau.lechDo) > .15) || dau.matSau > 0);
        if (!dau || (t - dau.last >= giuMat && !duoiToc)) {
            dau = viTriMatNa = phaTruoc = tamToc = mocTocDau = null;
            ngayCoToc = -Infinity;
            return;
        }

        if (duoiToc) {
            const dx = gioiHan((tamToc.x - mocTocDau.x)*.29, -dau.rong*.12, dau.rong*.12);
            const dy = gioiHan((tamToc.y - mocTocDau.y)*.29, -dau.rong*.12, dau.rong*.12);
            dau.x += dx; dau.px += dx;
            dau.y += dy; dau.py += dy;
            mocTocDau = {x:mocTocDau.x+dx, y:mocTocDau.y+dy};
            const yaw = Math.atan2(dau.R[2],dau.R[0]);
            const dichYaw = Math.sign(yaw || dau.lech || 1)*Math.PI;
            const goc = (dichYaw-yaw) * gioiHan((t-dau.tick)/280,0,.14);
            const c = Math.cos(goc), si = Math.sin(goc);
            const R = dau.R;
            const canX = R[1]*8.261778 + R[2]*4.481535;
            dau.R = [
                R[0]*c-R[2]*si, R[1],R[0]*si+R[2]*c,
                R[3]*c-R[5]*si, R[4],R[3]*si+R[5]*c,
                R[6]*c-R[8]*si, R[7],R[6]*si+R[8]*c
            ];
            // Giữ tâm hộp sọ tại chỗ khi chuyển từ mốc trán sang bám theo vùng tóc phía sau.
            const giua = (dau.R[1]*8.261778 + dau.R[2]*4.481535 - canX)*dau.sx;
            dau.px -= giua*.23;
            dau.matSau = gioiHan((Math.abs(yaw)-1.05)/1.45,0,1);
            dau.tick=t;
        }

        if (dich && layMau && chon.last > daKhoaMau) {
            const m = mauDa(layMau, video, chon, w, h);
            if (m) {
                const pace = 1 - Math.exp(-gioiHan(chon.last-daKhoaMau,1,140)/165);
                bangDa = Number.isFinite(daKhoaMau)
                    ? bangDa.map((v,i)=>v.map((c,k)=>c+gioiHan((m[i][k]-c)*pace,-16,16)))
                    : m;
                daKhoaMau = chon.last;
            }
        }

        const { x, y, rong, g, lech } = dau;
        const mo = duoiToc || giuMat > GIU_MAT
            ? 1
            : gioiHan((GIU_MAT - (t - dau.last)) / (GIU_MAT - MO_DAN), 0, 1);
        if (duoiToc || t - dau.last < 300 || (dich && t - chon.last < 350)) {
            batWorker();
            xinMatNa(video, t, w, h);
        }
        if (!ctx || !hienDaDau) return;

        const anhDa = ve3D.ve(w, h, dau, bangDa, mo, video);
        if (!anhDa) return;

        const pha = viTriMatNa;
        const khe = (m) => m
            ? gioiHan((Math.max(1500,nhip*1.65+240)-(t-m.t))/600,0,1)
                * (duoiToc ? 1 : gioiHan((.59-Math.abs(m.lech-lech))/.32,0,1))
            : 0;
        const mix = phaTruoc ? gioiHan((t-lucNhan)/150,0,1) : 1;
        const tinMoi = khe(pha)*mix;
        const tinCu = khe(phaTruoc)*(1-mix);
        const doTinCay = tinMoi+tinCu;
        const thoiGianPha = doTinCay > doHop ? 84 : 180;
        doHop += (doTinCay-doHop) * (1-Math.exp(-gioiHan(t-lanPha,1,70)/thoiGianPha));
        lanPha = t;
        if (!pha || doHop < .016 || doTinCay < .003) {
            ctx.drawImage(anhDa,0,0,w,h);
            return;
        }

        if (lopGhep.width!==anhDa.width || lopGhep.height!==anhDa.height) {
            lopGhep.width=hopMat.width=anhDa.width;
            lopGhep.height=hopMat.height=anhDa.height;
        }
        function veTheoDau(anh, moc, alpha, phep) {
            if (!moc || alpha < .004) return;
            const tiLe = rong/moc.rong;
            veHopMat.save();
            veHopMat.globalAlpha=alpha;
            veHopMat.globalCompositeOperation=phep;
            veHopMat.scale(hopMat.width/w,hopMat.height/h);
            veHopMat.translate(x,y);
            veHopMat.rotate(g-moc.g);
            veHopMat.drawImage(anh,(moc.trai-moc.x)*tiLe,(moc.tren-moc.y)*tiLe,moc.canh*tiLe,moc.canh*tiLe);
            veHopMat.restore();
        }
        const wCu = tinCu / doTinCay;
        const wMoi = tinMoi / doTinCay;
        const tranAnToan = dau.tran && !duoiToc && t-dau.last < 360;
        const moVien = gioiHan(rong*.029,2,7);

        // Hai mặt nạ nối tiếp cùng bám theo đầu. Pha dần khi có kết quả phân vùng mới.
        veHopMat.clearRect(0,0,hopMat.width,hopMat.height);
        veTheoDau(nenCu,phaTruoc,wCu,"source-over");
        veTheoDau(matNaCanvas,pha,wMoi,"lighter");
        ctx.save();
        ctx.globalAlpha *= mo*doHop;
        ctx.drawImage(hopMat,0,0,w,h);
        ctx.restore();

        veLopGhep.clearRect(0,0,lopGhep.width,lopGhep.height);
        veLopGhep.drawImage(anhDa,0,0);
        veHopMat.clearRect(0,0,hopMat.width,hopMat.height);
        veTheoDau(tocCu,phaTruoc,wCu,"source-over");
        veTheoDau(tocCanvas,pha,wMoi,"lighter");
        veHopMat.save();
        veHopMat.globalCompositeOperation = "destination-over";
        veHopMat.fillStyle = "rgba(255,255,255," + (1-doHop) + ")";
        veHopMat.fillRect(0,0,hopMat.width,hopMat.height);
        veHopMat.restore();
        if (tranAnToan) {
            veHopMat.save();
            veHopMat.scale(hopMat.width/w,hopMat.height/h);
            veMienTran(veHopMat,dau.tran,moVien);
            veHopMat.restore();
        }
        veLopGhep.save();
        veLopGhep.globalCompositeOperation = "destination-in";
        veLopGhep.drawImage(hopMat,0,0);
        veLopGhep.restore();
        ctx.drawImage(lopGhep,0,0,w,h);
    }

    function dung() {
        tatWorker();
        daKhoiDong = false;
        dau = null;
        daKhoaMau = lanGui = lanPha = -Infinity;
        doHop = 0;
        nhip = 245;
    }

    function chuanBi(video, tracks, approved, t) {
        ve(null, video, tracks, approved, t, false);
    }

    return { ve, chuanBi, dung };
}
