export function download(name, content, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([content], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export const currentPosition = () =>
    new Promise((resolve, reject) => {
        if (!navigator.geolocation) return reject({ code: 'LOCATION_UNAVAILABLE' });
        navigator.geolocation.getCurrentPosition(
            (p) => resolve({ latitude: +p.coords.latitude.toFixed(6), longitude: +p.coords.longitude.toFixed(6) }),
            () => reject({ code: 'LOCATION_UNAVAILABLE' }),
            { timeout: 10000 },
        );
    });

export const imageForm = (file) => {
    const body = new FormData();
    body.append('file', file);
    return body;
};
