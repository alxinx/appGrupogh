import { useState, type FormEvent } from 'react';
import { TarjetaAuth } from '../../compartido/TarjetaAuth';
import { Aviso, Boton, Campo, CampoContrasena } from '../../compartido/formulario';
import { ErrorApi, type ErroresCampo } from '../../compartido/api';
import { ingresar } from './api';

// Ingreso del operador. Valida en el navegador lo mismo que el backend (loginValidation:
// correo válido y contraseña escrita) para avisar sin ir al servidor; el backend revalida
// siempre (CLAUDE.md §5.3). La contraseña se manda tal cual: el login no la recorta.
const RE_CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const validar = (correo: string, password: string): ErroresCampo => ({
    ...(!RE_CORREO.test(correo.trim()) && { emailUsuario: 'Debe ser un email válido' }),
    ...(!password && { password: 'Escribe tu contraseña' })
});

export function Ingreso({ enlaceOlvido, alEntrar }: { enlaceOlvido: string; alEntrar: () => void }) {
    const [correo, setCorreo] = useState('');
    const [password, setPassword] = useState('');
    const [errores, setErrores] = useState<ErroresCampo>({});
    const [mensaje, setMensaje] = useState('');
    const [enviando, setEnviando] = useState(false);

    const enviar = async (e: FormEvent) => {
        e.preventDefault();
        const enNavegador = validar(correo, password);
        setErrores(enNavegador);
        setMensaje('');
        if (Object.keys(enNavegador).length) return;

        setEnviando(true);
        try {
            await ingresar({ emailUsuario: correo.trim(), password });
            alEntrar();
        } catch (error) {
            const fallo = error instanceof ErrorApi ? error : new ErrorApi('Algo salió mal. Intenta de nuevo.', 0);
            setErrores(fallo.errores);
            // Si el backend señaló un campo, el error va debajo de ese campo y no arriba.
            setMensaje(Object.keys(fallo.errores).length ? '' : fallo.message);
        } finally {
            setEnviando(false);
        }
    };

    return (
        <TarjetaAuth titulo="Portal del operador ✂️" texto="Ingresa con tu correo y tu contraseña.">
            <Aviso>{mensaje}</Aviso>
            <form onSubmit={enviar} noValidate>
                <Campo
                    etiqueta="Tu Email"
                    type="email"
                    name="emailUsuario"
                    autoComplete="username"
                    placeholder="Ingresa el email con que estás registrado"
                    value={correo}
                    onChange={(e) => setCorreo(e.target.value)}
                    error={errores.emailUsuario}
                />
                <CampoContrasena
                    etiqueta="Contraseña"
                    name="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    error={errores.password}
                />
                <div className="flex justify-end m-3">
                    <a href={enlaceOlvido} className="link">¿Olvidaste la contraseña? 🫣</a>
                </div>
                <Boton type="submit" className="w-full" cargando={enviando} textoCargando="Ingresando…">Ingresar</Boton>
            </form>
        </TarjetaAuth>
    );
}
