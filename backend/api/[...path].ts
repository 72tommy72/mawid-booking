// Vercel entry for the Mawid API.
//
// The catch-all file name is what makes the host hand the real path over as a
// route parameter: /api/v1/categories arrives as path=["v1","categories"].
// Express is mounted under /api/v1 itself, so the "/api" prefix is put back.
import app from "../src/app";

export default function handler(req: any, res: any): void {
    const query = req.query ?? {};
    const raw = query.path;
    const parts = Array.isArray(raw) ? raw.join("/") : typeof raw === "string" ? raw : "";
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
        if (key === "path") continue;
        if (Array.isArray(value)) value.forEach((item) => params.append(key, String(item)));
        else if (value !== undefined) params.append(key, String(value));
    }
    const search = params.toString();
    const target = parts.replace(/^\/+/, "");
    req.url = "/api/" + target + (search ? "?" + search : "");
    app(req, res);
}
