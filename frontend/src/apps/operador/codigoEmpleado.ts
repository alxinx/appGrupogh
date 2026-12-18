import { useEffect, useState } from 'react';
import { ErrorApi } from '../../compartido/api';
import { LARGO_CODIGO_EMPLEADO } from '../../compartido/formulario';
import { verificarCodigo } from './api';

/**
 * El código de empleado de una ventana del portal se revisa al completar los 5 dígitos (como en
 * el panel): el botón se habilita solo con un código válido del empleado de esta sesión. Un 401
 * (demasiados fallos) cierra la sesión. Una sola copia para todas las ventanas con código.
 */
export function useCodigoVerificado(codigo: string, onSesionCerrada: () => void) {
    const [verificado, setVerificado] = useState<{ estado: 'ok' | 'error' | null; mensaje: string }>({ estado: null, mensaje: '' });
    useEffect(() => {
        if (codigo.length !== LARGO_CODIGO_EMPLEADO) { setVerificado({ estado: null, mensaje: '' }); return; }
        let vigente = true;
        setVerificado({ estado: null, mensaje: 'Verificando…' });
        verificarCodigo(codigo)
            .then(r => { if (vigente) setVerificado({ estado: 'ok', mensaje: `Código verificado · ${r.nombre}` }); })
            .catch(e => {
                if (!vigente) return;
                if (e instanceof ErrorApi && e.status === 401) return onSesionCerrada();
                setVerificado({ estado: 'error', mensaje: e instanceof ErrorApi ? e.message : 'No se pudo verificar el código.' });
            });
        return () => { vigente = false; };
    }, [codigo]);   // eslint-disable-line react-hooks/exhaustive-deps
    return verificado;
}
