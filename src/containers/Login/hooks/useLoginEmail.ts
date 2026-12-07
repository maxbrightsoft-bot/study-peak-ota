import { useFormik } from 'formik';
import * as Yup from 'yup';
import { useTranslation } from 'react-i18next';
import { Role } from '@/utils/enums';
import { LoginEmailRequest } from '@/utils/types';
import { apiLoginEmail } from '../apiClients/accountService';
import useLogin from './useLogin';
import { useState } from 'react';
import { ACADEMY_DOMAIN } from '@/utils/constants';
import { isValidPassword } from '@/utils/helpers/password';
import { getDataStorage } from '@/utils/storage';
import useAuthStore from '@/store/useAuthStore';

const useLoginEmail = () => {
  const { t } = useTranslation();
  const { handleLogin } = useLogin();
  const setWeakPassword = useAuthStore(state => state.setWeakPassword)
  const [showPassword, setShowPassword] = useState(false);

  const toggleShowPassword = () => setShowPassword(prev => !prev);
  const resetShowPassword = () => setShowPassword(false);

  const validationSchema = Yup.object().shape({
    email: Yup.string()
      .trim()
      .required(t('email_required'))
      .test(
        'email-or-username',
        t('invalid_email_address'),
        (value) => !value || !value.includes('@') || Yup.string().email().isValidSync(value.trim())
      ),
    password: Yup.string()
      .required(t('password_required')),
  });

  const formik = useFormik({
    initialValues: {
      email: '',
      password: '',
    },
    validationSchema,
    onSubmit: async (values) => {
      const isKeepMeLoggedIn = true;
      const loginData: LoginEmailRequest = {
        email: values.email.trim(),
        password: values.password,
        role: Role.Student,
        isKeepMeLoggedIn,
      };
      await handleLogin(async () => {
        const academyDomain = await getDataStorage(ACADEMY_DOMAIN);
        const response = await apiLoginEmail(loginData, !academyDomain, academyDomain);
        return response.data;
      }, false);
      // Check password policy after login (password is still in form values): at least 8 characters.
      setWeakPassword(!isValidPassword(values.password))
    },
  });

  return {
    formik,
    isLoading: false,
    showPassword,
    toggleShowPassword,
    resetShowPassword,
  };
};

export default useLoginEmail;