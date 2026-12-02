import { useState } from 'react';
import { TarjetaAuth } from '../../compartido/TarjetaAuth';
import { Aviso, Boton } from '../../compartido/formulario';
import { ErrorApi } from '../../compartido/api';
import { salir, type Operador } from './api';

// Bienvenida del operador. Por ahora solo confirma el ingreso: lo que hará el portal (el panel
// de corte) se decide después.
export function Inicio({ operador, alSalir }: { operador: Operador; alSalir: () => void }) {
    const [saliendo, setSaliendo] = useState(false);
    const [error, setError] = useState('');

    const cerrarSesion = async () => {
        setSaliendo(true);
        setError('');
        try {
            await salir();
            alSalir();
        } catch (e) {
            setError(e instanceof ErrorApi ? e.message : 'No se pudo cerrar la sesión. Intenta de nuevo.');
            setSaliendo(false);
        }
    };

    return (
        <TarjetaAuth titulo={`Hola, ${operador.nombre} 👋`} texto="Ya estás dentro del portal del operador.">
            <p className="mt-4 mb-6 rounded-xl bg-gh-primarySoft border border-pink-100 text-gray-700 text-sm p-4" role="status">
                Muy pronto vas a ver aquí tu trabajo de corte.
            </p>
            <Aviso>{error}</Aviso>
            <Boton variante="secondary" className="w-full" icono="fi-rr-sign-out-alt" cargando={saliendo} textoCargando="Cerrando…" onClick={cerrarSesion}>
                Cerrar sesión
            </Boton>
        </TarjetaAuth>
    );
}
