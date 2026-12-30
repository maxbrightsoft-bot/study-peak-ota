import EditIcon from '@/assets/iconJSX/edit'
import GoogleIcon from '@/assets/iconJSX/google'
import TextField from '@/components/Input/TextField'
import SlideDrawerRoot from '@/components/ModalBase/SlideDrawerRoot'
import { palette } from '@/theme'
import { Ionicons } from '@expo/vector-icons'
import { Formik } from 'formik'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Platform, ScrollView, Text, TouchableOpacity, View } from 'react-native'
import { ScaledSheet } from 'react-native-size-matters'
import * as Yup from 'yup'
import { UserInfo } from '../configs/types'
import useAuthStore from '@/store/useAuthStore'
import CustomSelect from '@/components/Select/CustomSelect'
import SchoolSearchSelect from '@/components/Select/SchoolSearchSelect'
import ChangePasswordDialog from './ChangePasswordDialog'
import { setUsernameApi } from '@/containers/Login/apiClients/authService'
import { getErrorMessage, toast } from '@/utils/helpers'
import { isValidUsername, normalizeUsername } from '@/utils/helpers/usernameRules'

type Props = {
  open: boolean
  onClose: () => void
  gradeOptions: {
    label: string
    value: number
  }[]
  subjectOptions: {
    label: string
    value: string
  }[]
  handleUpdateInfo: (values: UserInfo) => Promise<void>
}

const Divider = () => <View style={styles.divider} />

type FormItemProps = {
  label: string
  name: string
  value: any
  onChange: (text: string) => void
  onBlur?: () => void
  error?: string
  editingField: string | null
  options?: {
    label: string
    value: any
  }[]
  setEditingField: (field: string | null) => void
  rightElement?: React.ReactNode
  badgeElement?: React.ReactNode
  actionElement?: React.ReactNode
}

const getOptionDisplayValue = (
  value: any,
  options?: { label: string; value: any }[]
) => {
  if (options?.length) {
    const match = options.find((o) => o.value === value)
    return match?.label ?? (value != null && value !== '' ? String(value) : '')
  }
  return value != null && value !== '' ? String(value) : ''
}

const FormItem = ({
  label,
  name,
  options,
  value,
  onChange,
  onBlur,
  error,
  editingField,
  setEditingField,
  rightElement,
}: FormItemProps) => {
  const isEditing = editingField === name
  const displayValue = useMemo(() => getOptionDisplayValue(value, options), [value, options])

  return (
    <View>
      <View style={styles.item}>
        <Text style={styles.label}>{label}</Text>

        <View style={styles.right}>
          {isEditing ? (
            name === 'schoolName' ? (
              <SchoolSearchSelect
                style={{ width: 150 }}
                value={value}
                onValueChange={onChange}
                placeholder={label}
              />
            ) : !!options?.length ? (
              <CustomSelect style={{ width: 100 }} onValueChange={onChange} value={value || ''} options={options} />
            ) : (
              <TextField
                value={value}
                onChangeText={onChange}
                style={styles.input}
                onBlur={() => {
                  onBlur?.()
                  setEditingField(null)
                }}
              />
            )
          ) : (
            <Text style={styles.valueText} numberOfLines={2} ellipsizeMode="tail">{displayValue}</Text>
          )}
          {rightElement}
          <TouchableOpacity onPress={() => setEditingField(isEditing ? null : name)}>
            <EditIcon color={palette.grey[500]} />
          </TouchableOpacity>
        </View>
      </View>
      {!!error && <Text style={styles.fieldErrorText}>{error}</Text>}
    </View>
  )
}

const phoneRegExp =
  /^((\\+[1-9]{1,4}[ \\-]*)|(\\([0-9]{2,3}\\)[ \\-]*)|([0-9]{2,4})[ \\-]*)*?[0-9]{3,4}?[ \\-]*[0-9]{3,4}?$/

const UpdateAccount = ({ open, onClose, handleUpdateInfo, gradeOptions, subjectOptions }: Props) => {
  const { t } = useTranslation()

  const validationSchema = useMemo(
    () =>
      Yup.object().shape({
        phoneNumber: Yup.string()
          .trim()
          .test(
            'is-valid-phone',
            t('phone_number_is_not_valid'),
            (phone?: string | null) =>
              !phone?.length || (phoneRegExp.test(phone) && phone.length >= 10)
          )
          .nullable(),
        parentName: Yup.string().nullable(),
        parentPhoneNumber: Yup.string()
          .trim()
          .test(
            'is-valid-phone',
            t('parent_phone_number_is_invalid'),
            (phone?: string | null) =>
              !phone?.length || (phoneRegExp.test(phone) && phone.length >= 10)
          )
          .nullable(),
        parentEmail: Yup.string()
          .trim()
          .matches(/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/, {
            message: t('invalid_email'),
            excludeEmptyString: true
          })
          .nullable(),
        schoolName: Yup.string().nullable(),
        major: Yup.string().nullable(),
        fullName: Yup.string().trim().required(t('full_name_required')),
        nickname: Yup.string().max(30).nullable(),
      }),
    [t]
  )
  const user = useAuthStore(state => state.user)
  const hasPassword = user?.hasPassword !== false
  const [editingField, setEditingField] = useState<string | null>(null)
  const [openChangePassword, setOpenChangePassword] = useState(false)
  const setUser = useAuthStore(state => state.setUser)
  const [userNameInput, setUserNameInput] = useState('')
  const [userNameError, setUserNameError] = useState('')
  const [savingUserName, setSavingUserName] = useState(false)
  const canSetUserName = user?.canSetUserName === true

  const handleSaveUserName = async () => {
    if (!isValidUsername(userNameInput)) {
      setUserNameError(t('username_invalid'))
      return
    }
    setUserNameError('')
    setSavingUserName(true)
    try {
      const userName = normalizeUsername(userNameInput)
      await setUsernameApi(userName)
      if (user) setUser({ ...user, userName, canSetUserName: false })
      toast.success(t('set_username_success'))
    } catch (error) {
      toast.error(getErrorMessage(t, error))
    } finally {
      setSavingUserName(false)
    }
  }

  const initialValues = {
    fullName: user?.fullName || '',
    nickname: user?.nickname || '',
    phoneNumber: user?.phoneNumber || '',
    parentName: user?.parentName || '',
    parentPhoneNumber: user?.parentPhoneNumber || '',
    parentEmail: user?.parentEmail || '',
    schoolName: user?.schoolName || '',
    grade: user?.grade || 1,
    major: user?.major || '',
  }

  return (
    <SlideDrawerRoot visible={open} onClose={onClose}>
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={onClose}
          activeOpacity={0.7}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
        >
          <Ionicons name="chevron-back-outline" size={24} color={palette.grey[800] || '#222'} />
        </TouchableOpacity>

        <Text style={styles.headerTitle}>{t('account_management')}</Text>

        <View style={{ width: 40 }} />
      </View>

      <View style={styles.container}>
        <Formik
          enableReinitialize
          initialValues={initialValues}
          validationSchema={validationSchema}
          onSubmit={(values) => {
            handleUpdateInfo({ ...values, parentEmail: values.parentEmail?.trim() || '' })
          }}
        >
          {({ values, errors, touched, submitCount, setFieldValue, setFieldTouched, handleChange, handleSubmit }) =>
          {
            return <>
              <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 100 }}>
                <View>
                  <View style={styles.profile}>
                    <View style={styles.profileRow}>
                      {editingField === 'fullName' ? (
                        <TextField
                          value={values.fullName}
                          onChangeText={(text: string) => {
                            setFieldTouched('fullName', true, false)
                            handleChange('fullName')(text)
                          }}
                          style={styles.profileInput}
                          onBlur={() => {
                            setFieldTouched('fullName', true, true)
                            setEditingField(null)
                          }}
                        />
                      ) : (
                        <Text numberOfLines={2} ellipsizeMode="tail" style={[styles.name, { fontSize: values.fullName ? 20 : 16, maxWidth: '60%' }]} onPress={() => setEditingField(editingField === 'fullName' ? null : 'fullName')}>{values.fullName || t('no_name')}</Text>
                      )}

                      <TouchableOpacity
                        onPress={() => setEditingField(editingField === 'fullName' ? null : 'fullName')}
                      >
                        <EditIcon color={palette.grey[500]} />
                      </TouchableOpacity>
                    </View>
                    {!!((touched.fullName || submitCount > 0) && errors.fullName) && (
                      <Text style={[styles.fieldErrorText, { paddingHorizontal: 0, marginTop: 4, paddingBottom: 0 }]}>
                        {errors.fullName}
                      </Text>
                    )}

                    <View style={styles.profileRow}>
                      {Platform.OS === 'android' && <GoogleIcon />}
                      <Text style={styles.email}>{user?.email}</Text>
                    </View>
                  </View>

                  <View style={styles.card}>
                    <FormItem
                      label={t('nickname') || '닉네임'}
                      name="nickname"
                      value={values.nickname}
                      onChange={handleChange('nickname')}
                      editingField={editingField}
                      setEditingField={setEditingField}
                    />
                    <Divider />
                    <FormItem
                      label={t('phone_number')}
                      name="phoneNumber"
                      value={values.phoneNumber}
                      onChange={(text) => {
                        setFieldTouched('phoneNumber', true, false)
                        handleChange('phoneNumber')(text)
                      }}
                      onBlur={() => setFieldTouched('phoneNumber', true, true)}
                      error={(touched.phoneNumber || submitCount > 0) ? errors.phoneNumber : undefined}
                      editingField={editingField}
                      setEditingField={setEditingField}
                    />

                    <Divider />
                    <FormItem
                      label={t('parent_name')}
                      name="parentName"
                      value={values.parentName}
                      onChange={handleChange('parentName')}
                      editingField={editingField}
                      setEditingField={setEditingField}
                    />
                    <Divider />

                    <FormItem
                      label={t('parent_phone_number')}
                      name="parentPhoneNumber"
                      value={values.parentPhoneNumber}
                      onChange={(text) => {
                        setFieldTouched('parentPhoneNumber', true, false)
                        handleChange('parentPhoneNumber')(text)
                      }}
                      onBlur={() => setFieldTouched('parentPhoneNumber', true, true)}
                      error={(touched.parentPhoneNumber || submitCount > 0) ? errors.parentPhoneNumber : undefined}
                      editingField={editingField}
                      setEditingField={setEditingField}
                    />
                    <Divider />

                    <FormItem
                      label={t('parent_email')}
                      name="parentEmail"
                      value={values.parentEmail}
                      onChange={(text) => {
                        setFieldTouched('parentEmail', true, false)
                        handleChange('parentEmail')(text)
                      }}
                      onBlur={() => setFieldTouched('parentEmail', true, true)}
                      error={(touched.parentEmail || submitCount > 0) ? errors.parentEmail : undefined}
                      editingField={editingField}
                      setEditingField={setEditingField}
                    />
                  </View>

                  <View style={styles.card}>
                    <FormItem
                      label={t('school')}
                      name="schoolName"
                      value={values.schoolName}
                      onChange={handleChange('schoolName')}
                      editingField={editingField}
                      setEditingField={setEditingField}
                    />

                    <Divider />

                    <FormItem
                      label={t('grade')}
                      name="grade"
                      value={values.grade}
                      options={gradeOptions}
                      onChange={(value) => setFieldValue('grade', value)}
                      editingField={editingField}
                      setEditingField={setEditingField}
                    />
                    <Divider />

                    <FormItem
                      label={t('major')}
                      name="major"
                      options={subjectOptions}
                      value={values.major}
                      onChange={(value) => setFieldValue('major', value)}
                      editingField={editingField}
                      setEditingField={setEditingField}
                    />
                  </View>

                  {(canSetUserName || (user?.userName && user.userName !== user.email)) && (
                    <View style={styles.card}>
                      <View style={styles.item}>
                        <Text style={styles.label}>{t('username')}</Text>
                        {canSetUserName ? (
                          <View style={styles.right}>
                            <TextField
                              value={userNameInput}
                              onChangeText={setUserNameInput}
                              error={userNameError}
                              autoCapitalize="none"
                              style={styles.input}
                            />
                            <TouchableOpacity disabled={savingUserName} onPress={handleSaveUserName}>
                              <Ionicons name="checkmark" size={22} color={palette.main[600]} />
                            </TouchableOpacity>
                          </View>
                        ) : (
                          <Text style={styles.valueText}>{user?.userName}</Text>
                        )}
                      </View>
                      {canSetUserName && <Text style={styles.usernameHint}>{t('username_hint')}</Text>}
                    </View>
                  )}

                  <View style={styles.card}>
                    <TouchableOpacity
                      style={styles.changePasswordItem}
                      onPress={() => setOpenChangePassword(true)}
                    >
                      <View style={styles.changePasswordLeft}>
                        <Ionicons name="lock-closed-outline" size={20} color={palette.grey[800]} />
                        <Text style={styles.changePasswordText}>
                          {hasPassword ? t('change_password') : t('create_password')}
                        </Text>
                      </View>
                      <Ionicons name="chevron-forward-outline" size={20} color={palette.grey[400]} />
                    </TouchableOpacity>
                  </View>

                  {/* <View style={styles.deleteCard}>
                  <Text style={styles.deleteText}>계정 삭제하기</Text>
                  <Text style={styles.deleteWarning}>복구는 불가능합니다.</Text>
                </View> */}
                </View>
              </ScrollView>

              <TouchableOpacity style={styles.button} onPress={() => handleSubmit()}>
                <Text style={styles.buttonText}>{t('save')}</Text>
              </TouchableOpacity>
            </>}
          }
        </Formik>
      </View>

      <ChangePasswordDialog
        visible={openChangePassword}
        onClose={() => setOpenChangePassword(false)}
      />
    </SlideDrawerRoot>
  )
}

export default UpdateAccount

const styles = ScaledSheet.create({
  usernameHint: {
    fontSize: '11@ms',
    color: palette.grey[500],
    paddingBottom: '12@ms',
  },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: '20@ms',
    paddingVertical: '16@ms',
    borderBottomWidth: '1@ms',
    borderBottomColor: '#eee'
  },
  headerTitle: {
    fontSize: '16@ms',
    fontWeight: '600',
    color: '#222'
  },

  backButton: {
    width: '40@ms',
    height: '40@ms',
    alignItems: 'center',
    justifyContent: 'center',
  },

  container: {
    flex: 1,
    backgroundColor: '#f4f4f4',
    paddingHorizontal: '20@ms'
  },

  profile: {
    gap: '6@ms',
    alignItems: 'center',
    marginBottom: '58@ms',
    marginTop: '47@ms'
  },

  name: {
    fontWeight: '600',
    color: '#222222'
  },

  email: {
    fontSize: '16@ms',
    color: palette.grey[900]
  },

  card: {
    backgroundColor: '#fff',
    borderRadius: '12@ms',
    marginBottom: '16@ms',
    overflow: 'hidden'
  },

  item: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: '20@ms',
    paddingHorizontal: '16@ms'
  },

  label: {
    fontSize: '16@ms',
    fontWeight: '600',
    color: '#222',
    flexShrink: 0,
    marginRight: '8@ms',
  },

  right: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    minWidth: 0,
  },

  input: {
    fontSize: '15@ms',
    color: '#6A3DE8',
    minWidth: '120@ms',
  },

  divider: {
    height: '1@ms',
    backgroundColor: '#eee'
  },

  deleteCard: {
    backgroundColor: '#fff',
    borderRadius: '12@ms',
    paddingHorizontal: '15@ms',
    paddingVertical: '20@ms',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center'
  },

  deleteText: {
    fontSize: '16@ms',
    fontWeight: '600'
  },

  deleteWarning: {
    color: '#DB4D4D',
    fontSize: '12@ms',
    fontWeight: 600
  },
  button: {
    backgroundColor: palette.main[600],
    marginBottom: '20@ms',
    paddingVertical: '16@ms',
    borderRadius: '12@ms',
    alignItems: 'center'
  },

  buttonText: {
    color: '#fff',
    fontSize: '15@ms',
    fontWeight: '600'
  },
  valueText: {
    flex: 1,
    flexShrink: 1,
    fontSize: '14@ms',
    color: palette.main[600],
    marginRight: '4@ms',
    fontWeight: '500',
    textAlign: 'right',
  },

  profileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: '6@ms'
  },

  profileInput: {
    fontSize: '18@ms',
    color: palette.main[600],
    minWidth: '120@ms',
    textAlign: 'center'
  },
  verifiedBadge: {
    backgroundColor: '#E8F5E9',
    paddingHorizontal: '6@ms',
    paddingVertical: '2@ms',
    borderRadius: '4@ms',
    marginRight: '6@ms'
  },
  verifiedText: {
    color: '#2E7D32',
    fontSize: '11@ms',
    fontWeight: '700'
  },
  unverifiedBadge: {
    backgroundColor: '#FFEBEE',
    paddingHorizontal: '6@ms',
    paddingVertical: '2@ms',
    borderRadius: '4@ms',
    marginRight: '2@ms'
  },
  unverifiedText: {
    color: '#C62828',
    fontSize: '11@ms',
    fontWeight: '700'
  },
  verifyBtn: {
    backgroundColor: 'rgba(95, 48, 170, 0.1)',
    paddingHorizontal: '16@ms',
    height: '48@ms',
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: '10@ms',
    marginRight: '6@ms',
    borderWidth: 1,
    borderColor: '#6A3DE8'
  },
  verifyBtnText: {
    color: '#6A3DE8',
    fontSize: '13@ms',
    fontWeight: '700'
  },
  changePasswordItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: '20@ms',
    paddingHorizontal: '16@ms'
  },
  changePasswordLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: '8@ms'
  },
  changePasswordText: {
    fontSize: '16@ms',
    fontWeight: '600',
    color: '#222'
  },
  multilineItem: {
    paddingVertical: '16@ms',
    paddingHorizontal: '16@ms',
    gap: '8@ms'
  },
  multilineHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center'
  },
  multilineContent: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: '36@ms'
  },
  multilineInput: {
    fontSize: '15@ms',
    color: '#6A3DE8',
    flex: 1,
    marginRight: '8@ms'
  },
  multilineValueText: {
    fontSize: '14@ms',
    color: palette.main[600],
    fontWeight: '500',
    flex: 1,
    marginRight: '8@ms'
  },
  multilineRightElement: {
    flexDirection: 'row',
    alignItems: 'center'
  },
  fieldErrorText: {
    color: '#C62828',
    fontSize: '12@ms',
    paddingHorizontal: '16@ms',
    paddingBottom: '10@ms',
    marginTop: '-8@ms'
  }
}
)
