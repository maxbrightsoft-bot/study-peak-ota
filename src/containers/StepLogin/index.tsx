import React, { useMemo } from "react";

import * as yup from "yup";
import { Formik } from "formik";
import StepItem from "./components/StepItem";
import useStep from "./hooks/useStep";

const phoneRegExp =
  /^((\\+[1-9]{1,4}[ \\-]*)|(\\([0-9]{2,3}\\)[ \\-]*)|([0-9]{2,4})[ \\-]*)*?[0-9]{3,4}?[ \\-]*[0-9]{3,4}?$/;

const schema = (t: any) =>
  yup.object().shape({
    fullName: yup.string().trim().required(t("full_name_is_required")),
    email: yup.string().when("loginMethod", {
      is: "Apple",
      then: (schema) =>
        schema
          .trim()
          .matches(/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/, t("invalid_email"))
          .required(t("email_is_required")),
      otherwise: (schema) => schema.notRequired(),
    }),
    phoneNumber: yup
      .string()
      .trim()
      .test(
        "is-valid-phone",
        t("phone_number_is_not_valid"),
        (val?: string) => !val || phoneRegExp.test(val)
      )
      .nullable(),
    parentName: yup.string().trim().required(t("parent_name_is_required")),
    parentPhoneNumber: yup
      .string()
      .trim()
      .matches(phoneRegExp, {
        message: t("parent_phone_number_is_invalid"),
      })
      .required(t("parent_phone_number_is_required")),
    parentEmail: yup
      .string()
      .trim()
      .matches(/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/, {
        message: t("invalid_email"),
        excludeEmptyString: true,
      })
      .nullable(),
    grade: yup.number(),
    major: yup.string().nullable(),
    schoolName: yup.string().trim().required(t("school_name_is_required")),
  });

const StepLogin = () => {
  const { t, user, handleSubmit } = useStep();
  const validationSchema = useMemo(() => schema(t), [t]);
  const initValues = {
    loginMethod: user?.loginMethod || "",
    fullName: user?.fullName || "",
    email: user?.email || "",
    phoneNumber: user?.phoneNumber || "",
    parentName: user?.parentName || "",
    parentPhoneNumber: user?.parentPhoneNumber || "",
    parentEmail: user?.parentEmail || "",
    schoolName: user?.schoolName || "",
    grade: user?.grade || 1,
    major: user?.major || null,
  };

  return (
    <>
      <Formik
        initialValues={initValues}
        onSubmit={handleSubmit}
        enableReinitialize={true}
        validationSchema={validationSchema}
      >
        {({ setFieldValue, values, errors, touched, setFieldTouched }) => (
          <StepItem
            touched={touched}
            setFieldTouched={setFieldTouched}
            values={values}
            errors={errors}
            setFieldValue={setFieldValue}
          />
        )}
      </Formik>
    </>
  );
};

export default StepLogin;
