import type { ReactNode } from 'react';

// Tarjeta de las pantallas de acceso, la misma del panel (views/components/tarjetaAuth.pug):
// logo, título y texto, con el contenido de cada pantalla debajo. Usa las clases del panel
// (.cardLogin, .h1, .p), así que se ve igual que el login de siempre.
//
// Centrada en la pantalla, como el layout de Pug (views/layout/index.pug).
export function TarjetaAuth({ titulo, texto, children }: { titulo: string; texto?: string; children: ReactNode }) {
    return (
        <main className="min-h-screen flex items-center justify-center p-4">
            <section className="w-full max-w-md cardLogin rounded-xl shadow-lg p-6 sm:p-8">
                <div className="flex justify-center mb-6">
                    <img src="/img/logo.png" width={100} alt="Grupo GH" />
                </div>
                <h1 className="h1">{titulo}</h1>
                {texto && <p className="p">{texto}</p>}
                {children}
            </section>
        </main>
    );
}
