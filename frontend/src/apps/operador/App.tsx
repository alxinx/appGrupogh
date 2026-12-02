import { useCallback, useEffect, useState } from 'react';
import { ErrorApi } from '../../compartido/api';
import { TarjetaAuth } from '../../compartido/TarjetaAuth';
import { Aviso, Boton } from '../../compartido/formulario';
import { consultarSesion, type Sesion } from './api';
import { Ingreso } from './Ingreso';
import { Tablero } from './Tablero';

// Portal del operador: la sesión decide la pantalla. La verdad la tiene el servidor
// (GET /operador/api/sesion); al entrar o salir se vuelve a preguntar en vez de suponer.
export function App() {
    const [sesion, setSesion] = useState<Sesion | null>(null);
    const [error, setError] = useState('');

    const cargar = useCallback(async () => {
        setError('');
        try {
            setSesion(await consultarSesion());
        } catch (e) {
            setError(e instanceof ErrorApi ? e.message : 'No se pudo cargar el portal.');
        }
    }, []);

    useEffect(() => { cargar(); }, [cargar]);

    if (error) {
        return (
            <TarjetaAuth titulo="No pudimos abrir el portal">
                <Aviso>{error}</Aviso>
                <Boton className="w-full" icono="fi-rr-refresh" onClick={cargar}>Intentar de nuevo</Boton>
            </TarjetaAuth>
        );
    }
    // Mientras llega la sesión no se pinta nada: la consulta es local y tarda milisegundos,
    // y un "cargando" que parpadea se ve peor que un instante en blanco.
    if (!sesion) return null;

    return sesion.usuario
        ? <Tablero operador={sesion.usuario} alSalir={cargar} />
        : <Ingreso enlaceOlvido={sesion.enlaceOlvido} alEntrar={cargar} />;
}
