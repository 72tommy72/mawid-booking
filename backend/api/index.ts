// Vercel entry for the Mawid API.
//
// The project routes every request here and passes the real path as ?path=...,
// so the URL Express expects is rebuilt before the app sees it. The /api/v1
// prefix stays: the routers are mounted under it.
import app from "../src/app";

export default function handler(req: any, res: any): void {
    const url: string = typeof req.url === "string" ? req.url : "/";
    const queryAt = url.indexOf("?");
    const search = queryAt >= 0 ? url.slice(queryAt + 1) : "";
    const params = new URLSearchParams(search);
    const forwarded = params.getAll("path");
    if (forwarded.length) {
        const rest = new URLSearchParams();
        params.forEach((value, key) => {
            if (key !== "path") rest.append(key, value);
        });
        const suffix = rest.toString();
        const target = forwarded[0].replace(/^\/+/, "");
        req.url = "/" + target + (suffix ? "?" + suffix : "");
    }
    app(req, res);
}
