# bubble sort
def bubble_sort(items):
    a = list(items)
    for i in range(len(a)):
        for j in range(len(a) - 1 - i):
            if a[j] > a[j + 1]:
                a[j], a[j + 1] = a[j + 1], a[j]
    return a

print(bubble_sort([5, 2, 9, 1]))
# อธิบาย: สลับตัวที่อยู่ติดกันไปเรื่อยๆ จนเรียงเสร็จ
